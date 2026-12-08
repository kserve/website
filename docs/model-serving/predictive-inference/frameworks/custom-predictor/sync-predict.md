---
title: Keep a Custom Predictor Responsive During Synchronous Prediction
description: Detect slow synchronous predict() calls, run thread-safe blocking prediction on worker threads, and compare latency before and after the change
---

# Keep a Custom Predictor Responsive During Synchronous Prediction

A custom predictor that implements `def predict(...)` runs that method on the model server's event loop. This guide
explains when that becomes a problem, how to detect it from the model server logs, how to migrate a predictor to an
execution mode that keeps the server responsive, and how to measure the result.

## Why synchronous prediction can make a server unresponsive

The KServe model server handles HTTP requests with an asyncio event loop. Each serving process (`--workers`) has one
loop, and that loop also answers the model readiness endpoint, server health endpoints, `/metrics`, and every other
request routed to the process. KServe awaits an `async def predict(...)` handler, so the loop can serve other requests
whenever the handler awaits nonblocking I/O. KServe calls `def predict(...)` directly on the loop thread by default.
Other work scheduled on that loop waits until the handler returns or raises.

[kserve/kserve#3950](https://github.com/kserve/kserve/issues/3950) describes the production impact. A custom predictor
took about three seconds per inference. When several requests queued, the liveness probe did not get a response in
time and Kubernetes restarted the container. The same report saw `queue-proxy` errors under load. In
[kserve/kserve#3592](https://github.com/kserve/kserve/discussions/3592), the operator used `containerConcurrency: 1`
to limit each pod to one in-flight request and relaxed the probe settings.
[kserve/kserve#5019](https://github.com/kserve/kserve/issues/5019) proposed moving synchronous calls off the event loop
while preserving existing synchronous predictor code. [kserve/kserve#5020](https://github.com/kserve/kserve/pull/5020)
implements that opt-in on the existing `Model` class. [kserve/kserve#6541](https://github.com/kserve/kserve/issues/6541)
tracks the warning that helps operators discover slow inline handlers before changing how they run.

The effect is easy to reproduce. The [comparison later in this guide](#compare-latency-before-and-after) sends 16
requests, four at a time, to a predictor whose `predict()` blocks for 500 ms, while a separate client polls the model
readiness endpoint with a 100 ms delay between checks. One local run produced these results:

| Execution mode | Prediction latency p50 | Readiness latency p50 / max | Throughput |
| --- | --- | --- | --- |
| Inline `def predict` (default) | 2005 ms | 1905 ms / 1911 ms | 1.99 requests/s |
| `offload_sync_predict=True` with four worker threads | 503 ms | 1 ms / 6 ms | 7.94 requests/s |

In inline mode, concurrent requests wait behind other predictions and a readiness check can wait almost two seconds.
That exceeds a one-second probe timeout. Your numbers depend on the workload, hardware, and settings.

## Check which features your SDK supports

Check the Python SDK in the predictor image. The SDK used by a custom model server can differ from the KServe
controller version installed in the cluster.

| Feature | What to look for in the SDK |
| --- | --- |
| Offload synchronous prediction to worker threads | `offload_sync_predict` on `Model.__init__`, added in [kserve/kserve#5020](https://github.com/kserve/kserve/pull/5020) |
| Warn when inline synchronous prediction holds the event-loop thread too long | `sync_predict_warning_threshold_ms` and `sync_predict_warning_interval_seconds` on `Model.__init__`, from [kserve/kserve#6547](https://github.com/kserve/kserve/pull/6547) |

The KServe v0.21.0 and v0.22.0-rc1 source tags lack these SDK options. To check your own build, run this command in the
predictor environment. On Kubernetes, prepend `kubectl exec pod/<pod-name> -c kserve-container --` to run it in the
predictor container:

```bash
python -c 'from importlib.metadata import version; from inspect import signature; from kserve import Model; print(version("kserve")); print(signature(Model.__init__))'
```

If an argument is missing, rebuild the predictor image with an SDK that includes it before passing it to `Model`.
The offload example works with any SDK that has `offload_sync_predict`. The warning appears only if that build also
includes the diagnostic.

## Choose an execution mode

| Work done in `predict()` | Recommended approach |
| --- | --- |
| I/O through a client with an async API, such as `httpx.AsyncClient` or an async database driver | Implement `async def predict(...)` and await the I/O |
| Blocking I/O, such as a synchronous HTTP, database, object storage, or file call, where the model and clients are thread-safe | Keep `def predict(...)` and set `offload_sync_predict=True` |
| An `async def predict(...)` that calls blocking code | Replace the blocking client with an async one, or wrap the blocking call in `await asyncio.to_thread(...)`. `offload_sync_predict` has no effect on async handlers |
| CPU-bound Python computation | Scale with replicas or `--workers` processes, or use a serving runtime built for the framework. Python threads contend for the GIL, so offloading rarely adds CPU throughput |
| A model, client, or accelerator context that is not thread-safe or must stay on one thread | Keep the default inline execution until the implementation supports concurrent calls from worker threads |

Offloading is most useful when `predict()` spends its time waiting on blocking I/O. For CPU- or GPU-bound inference,
measure how offloading affects responsiveness on your workload. Concurrent calls can increase memory and accelerator
usage.

Signs that synchronous prediction is blocking the event loop include:

- Readiness or liveness probe failures and pod restarts that line up with long or bursty prediction traffic.
- Health and `/metrics` requests that take about as long as a prediction while predictions are running.
- Prediction latency that grows with the number of concurrent requests even though each request does the same work.
- The slow synchronous prediction warning described in the next section.

## Detect slow synchronous prediction

### The slow synchronous prediction warning

When an inline synchronous `predict()` call occupies the event loop thread for more than 100 milliseconds, KServe logs
a warning after the call returns or raises. It logs at most one warning every 60 seconds per model instance in each
serving process. The warning is a `WARNING` record on the `kserve` logger and looks like this:

```text
kserve WARNING … Synchronous predict for model slow-io (SlowIOModel.predict) occupied the event-loop thread for 500.180 ms (threshold: 100.000 ms). …
```

The message contains the model name, the handler, the elapsed time, and the threshold. It does not include request
bodies, headers, or exception messages.

Configure the threshold and interval in the model constructor:

```python
from kserve import Model


class MyModel(Model):
    def __init__(self, name: str):
        super().__init__(
            name,
            sync_predict_warning_threshold_ms=250,
            sync_predict_warning_interval_seconds=60,
        )

    def predict(self, payload, headers=None):
        return {"predictions": payload["instances"]}
```

Both settings accept finite, non-negative numbers. Set `sync_predict_warning_threshold_ms=0` to disable timing and
warnings, or `sync_predict_warning_interval_seconds=0` to log every call that exceeds the threshold. Pick a threshold
well below your probe timeout and your latency objective.

Keep these limits in mind when you read the warning:

- The elapsed time measures how long the event loop thread was occupied. CPU work, native code, and process scheduling
  pauses count toward it, so a warning alone does not prove that the handler performs blocking I/O.
- The warning is written after `predict()` finishes. A handler that never returns produces no warning.
- The interval hides additional slow calls. Use the prediction latency metric below for the full distribution.
- Only synchronous `predict()` calls that KServe runs inline are measured. Async handlers, offloaded predictions,
  `preprocess()`, `postprocess()`, `explain()`, and calls you make directly to `model.predict()` are not measured.

### Find the warning in the logs

When you run the model server locally, the warning appears on standard error. Filter for it with:

```bash
python model.py 2>&1 | grep "Synchronous predict"
```

On Kubernetes, read the logs of the `kserve-container` in the predictor pods. Replace `custom-model` with the name of
your InferenceService:

```bash
kubectl logs -l serving.kserve.io/inferenceservice=custom-model -c kserve-container --since=30m --tail=-1 \
  | grep "Synchronous predict"
```

If the container restarted, check the previous container's logs for warnings that were emitted before it stopped:

```bash
kubectl logs <pod-name> -c kserve-container --previous | grep "Synchronous predict"
```

Check whether the warnings coincide with probe failures and restarts:

```bash
kubectl get pods -l serving.kserve.io/inferenceservice=custom-model
kubectl describe pod <pod-name>
```

Compare warning timestamps with the `RESTARTS` column and `Liveness probe failed` or `Readiness probe failed` events
to see whether the symptoms overlap. If you set a custom log level or supplied your own logging configuration, make
sure the `kserve` logger still emits `WARNING` records.

If you see probe failures without a warning, check the SDK and logger above, then confirm that the slow stage is
inline `predict()`. To verify the diagnostic on a test replica, leave offload disabled, set
`sync_predict_warning_interval_seconds=0`, and send a prediction through the serving endpoint that takes longer
than the configured threshold. Restore the warning interval after the test. If the request never finishes, look
at probe events and timeouts on the model's dependencies as the warning is emitted only after the call exits.

### Related latency signals

Latency logging, enabled by default with `--enable_latency_logging`, includes per-request `predict_ms` in the
`kserve.trace` logger. The `/metrics` endpoint exposes the `request_predict_seconds` histogram for each
`model_name`:

```bash
curl -s localhost:8080/metrics | grep '^request_predict_seconds'
```

When prediction is offloaded, `request_predict_seconds` includes the time a request waits for a free worker thread.

## Migrate an existing synchronous predictor

1. **Find the slow model.** Confirm the problem with the warning, probe failures, or the comparison below before you
   change the execution mode.
2. **Review what `predict()` does.** Separate waiting on I/O from CPU or GPU work, and pick a mode from the
   [table above](#choose-an-execution-mode).
3. **Check thread safety before you offload.** With offloading, several requests can call `predict()` at the same
   time on different threads. Review attributes that `predict()` mutates, such as counters, caches, buffers, and lazily
   created clients. Check that the HTTP, database, and storage clients you share across calls support concurrent use,
   and that the framework and accelerator allow concurrent inference on the same model object. Protect shared state
   with a lock, or create per-call or per-thread objects where needed.
4. **Enable the option.** Pass `offload_sync_predict=True` to the existing `Model` constructor. Keep the same
   `predict()` signature, payload, response, and response-header options. Rebuild the predictor image with the
   supported SDK and deploy it to a test InferenceService.
5. **Bound concurrency.** Set the number of worker threads as described in
   [Configure worker threads](#configure-worker-threads), and set timeouts on the blocking calls inside `predict()`.
6. **Review admission and probes.** The worker pool caps running predictions and can queue additional requests. In
   Knative, use `containerConcurrency` to bound concurrent requests admitted to each pod. Tune admission and probe
   settings against your measured latency and resource use.
7. **Measure before and after.** Follow [Compare latency before and after](#compare-latency-before-and-after) and roll
   out gradually. Check output and error behavior under concurrent requests. If they regress, roll back to the
   previous image or set `offload_sync_predict=False` and redeploy.

The code change itself is small:

```diff
 class MyModel(Model):
     def __init__(self, name: str):
-        super().__init__(name)
+        super().__init__(name, offload_sync_predict=True)

     def predict(self, payload, headers=None):
         return self.client.lookup(payload["instances"])
```

Offloaded calls are not measured by the slow synchronous prediction warning, so the warning stops after migration even
if each prediction still takes the same time. Use prediction latency and readiness latency to confirm the result.

Offloading changes these behaviors:

- Only prediction dispatched through the KServe request pipeline runs on a worker thread. A direct
  `model.predict(...)` call stays synchronous.
- `preprocess()` and `postprocess()` still run on the event loop. Move blocking work out of those hooks separately.
- The request's context variables are copied into the worker thread. Changes the worker makes to context variables do
  not propagate back to the request.
- Cancelling a request, for example after a client timeout, does not stop a thread that is already running
  `predict()`. The call continues until it returns, so set timeouts on the underlying I/O.

To migrate to an async handler instead, replace the blocking client with its async counterpart and await it:

```python
import httpx

from kserve import Model


class FeatureLookupModel(Model):
    def __init__(self, name: str):
        super().__init__(name)
        self.client = httpx.AsyncClient(timeout=5.0)
        self.ready = True

    async def predict(self, payload, headers=None):
        response = await self.client.post("http://feature-store/lookup", json=payload)
        response.raise_for_status()
        return {"predictions": response.json()["features"]}
```

Declaring `async def` alone does not help. Blocking calls inside an async handler still block the event loop.

## Configure worker threads

Offloaded predictions run on one of two thread pools in each serving process:

- By default, they use the event loop's default executor. `--max_asyncio_workers` sets its size, which defaults to
  `min(32, available CPUs + 4)`. Other code that uses the default executor, such as `asyncio.to_thread`, shares this pool.
- When the `ASYNC_MODEL_WORKERS` environment variable is a positive integer, all offloaded predictions in the process
  share a dedicated pool of that size. Unset, invalid, and non-positive values fall back to the default executor.

Each serving process has its own pool. The REST worker setup in [kserve/kserve#5020](https://github.com/kserve/kserve/pull/5020)
also applies `--max_asyncio_workers` to each spawned REST worker. A pod with `--workers=2` and
`ASYNC_MODEL_WORKERS=4` can therefore run up to eight offloaded predictions at the same time, subject to request
admission. `ASYNC_MODEL_WORKERS` does not limit `async def` handlers.

This InferenceService runs one serving process with four dedicated worker threads and lets the queue-proxy hold
requests beyond four:

```yaml
apiVersion: serving.kserve.io/v1beta1
kind: InferenceService
metadata:
  name: custom-model
spec:
  predictor:
    containerConcurrency: 4
    containers:
      - name: kserve-container
        image: ${DOCKER_USER}/custom-model:v1
        args:
          - --workers=1
          - --model_name=custom-model
        env:
          - name: ASYNC_MODEL_WORKERS
            value: "4"
```

`containerConcurrency` applies to Knative deployments. With other deployment modes, limit concurrency at the gateway
or client.

## Compare latency before and after

Run the same load against the inline and offloaded versions of a predictor and compare prediction latency, readiness
latency, and throughput. The example below uses `time.sleep` as a stand-in for blocking I/O so that you can try the
comparison before changing your own model.

### Run the comparison locally

Use a virtual environment with Python 3.11 to 3.13 and an SDK that [supports offloading](#check-which-features-your-sdk-supports).
If you're using a KServe source checkout with the feature, run `python -m pip install ./python/kserve` from the checkout
root. For the warning comparison, use an SDK build that also includes the diagnostic.

This predictor runs inline by default and offloads prediction when started with `--offload`:

```python title="model.py"
import argparse
import time

from kserve import Model, ModelServer


class SlowIOModel(Model):
    def __init__(self, name: str, offload: bool):
        super().__init__(name, offload_sync_predict=offload)
        self.ready = True

    def predict(self, payload, headers=None):
        # Stand-in for a blocking HTTP, database, or file call.
        time.sleep(0.5)
        return {"predictions": payload["instances"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offload", action="store_true")
    args, _ = parser.parse_known_args()
    ModelServer(http_port=8080, enable_grpc=False, max_asyncio_workers=4).start(
        [SlowIOModel("slow-io", offload=args.offload)]
    )
```

This client uses only the Python standard library. It sends prediction requests at a fixed concurrency while a
background thread polls the model readiness endpoint every 100 ms, then prints latency percentiles and throughput:

```python title="compare.py"
import argparse
import json
import statistics
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor


def timed_request(url, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        url, data=data, headers={"Content-Type": "application/json"}
    )
    started = time.perf_counter()
    with urllib.request.urlopen(request, timeout=120) as response:
        response.read()
    return time.perf_counter() - started


def summarize(name, seconds):
    milliseconds = sorted(value * 1000 for value in seconds)
    p95 = milliseconds[round(0.95 * (len(milliseconds) - 1))]
    print(
        f"{name}: n={len(milliseconds)} p50={statistics.median(milliseconds):.0f}ms "
        f"p95={p95:.0f}ms max={milliseconds[-1]:.0f}ms"
    )


parser = argparse.ArgumentParser()
parser.add_argument("--url", default="http://localhost:8080")
parser.add_argument("--model", default="slow-io")
parser.add_argument("--requests", type=int, default=16)
parser.add_argument("--concurrency", type=int, default=4)
args = parser.parse_args()
if args.requests < 1 or args.concurrency < 1:
    parser.error("--requests and --concurrency must be positive")

predict_url = f"{args.url}/v1/models/{args.model}:predict"
ready_url = f"{args.url}/v1/models/{args.model}"
body = {"instances": [1]}

finished = threading.Event()


def probe_readiness():
    readiness = []
    while not finished.is_set():
        readiness.append(timed_request(ready_url))
        finished.wait(0.1)
    return readiness


with ThreadPoolExecutor(max_workers=1) as probes:
    pending_readiness = probes.submit(probe_readiness)
    started = time.perf_counter()
    try:
        with ThreadPoolExecutor(args.concurrency) as pool:
            predictions = list(
                pool.map(lambda _: timed_request(predict_url, body), range(args.requests))
            )
        elapsed = time.perf_counter() - started
    finally:
        finished.set()
    readiness = pending_readiness.result()

summarize("predict", predictions)
summarize("readiness", readiness)
print(f"throughput: {args.requests / elapsed:.2f} requests/s over {elapsed:.1f}s")
```

Start the inline version and run the client from a second terminal:

```bash
python model.py
```

```bash
python compare.py
```

:::tip[Expected Output]
```bash
predict: n=16 p50=2005ms p95=2012ms max=2015ms
readiness: n=5 p50=1905ms p95=1911ms max=1911ms
throughput: 1.99 requests/s over 8.0s
```
:::

The server log also contains the slow synchronous prediction warning. Stop the server, start it with offloading, and
run the same client again:

```bash
python model.py --offload
```

```bash
python compare.py
```

:::tip[Expected Output]
```bash
predict: n=16 p50=503ms p95=505ms max=506ms
readiness: n=20 p50=1ms p95=2ms max=6ms
throughput: 7.94 requests/s over 2.0s
```
:::

Inline, the readiness checks wait for the running predictions and the requests run one at a time. Offloaded, the
readiness checks return in milliseconds and four predictions run at the same time, which matches
`max_asyncio_workers=4`. Leave `ASYNC_MODEL_WORKERS` unset for this comparison so the server uses that setting.
Repeat with `python compare.py --concurrency 1` in both modes to see the effect on readiness with one prediction in
flight at a time. Increase `--concurrency` above the worker count to see requests wait for a free thread.
Exact timings vary between runs and machines.

### Compare on Kubernetes

To compare your own model, deploy the current version and the offloaded version as two InferenceServices, or roll out
the offloaded version as a canary. Use the same SDK version, model and dependencies, resources, process count, and
probe settings. Warm up both versions, then repeat the test with the same inputs, concurrency, and request timeouts.

Replace the `body` assignment in `compare.py` with a representative request for your model. Then forward the
model server port of a predictor pod and run the client with `--model` set to your model name:

```bash
kubectl port-forward pod/<pod-name> 8080:8080
```

```bash
python compare.py --model custom-model --requests 64 --concurrency 8
```

Port forwarding measures the model server without the ingress and queue-proxy. To include them, send the load
through your ingress with a load testing tool. The sample client is intended for successful calls. For production
comparisons, use a load tool that records errors and timeouts alongside latency.

Collect the same signals for both versions:

- Readiness and liveness latency during load, and probe failures and restarts from `kubectl describe pod`.
- Prediction latency at p50, p95, and p99, and throughput at the same offered load.
- Error rate, including timeouts and `queue-proxy` errors.
- Memory and accelerator usage at the highest concurrency you allow.

#### Example results on kind

On a single-node kind cluster with Kubernetes 1.34.0 and KServe v0.21.0 in Standard mode, two InferenceServices
used the same image of the sample predictor above. The image used an SDK built from
[the diagnostic PR's source commit](https://github.com/anencore94/kserve/commit/e1adb0d58222bd587792cecc6eb8bf99e69542b0),
which includes both SDK features. Each InferenceService had one replica and one serving process.
`ASYNC_MODEL_WORKERS=4` was set for both, and the offloaded variant started with `--offload`.

A client pod sent one warm-up request and then 16 requests directly to each predictor pod's HTTP port, with
four requests in flight. The kubelet checked `/v1/models/slow-io` every second. Readiness used a one-second timeout
and a failure threshold of one. Liveness used a five-second timeout and a failure threshold of three.

| Signal | Inline | Offloaded |
| --- | ---: | ---: |
| Successful predictions | 16/16 | 16/16 |
| Prediction latency p95 | 2,010 ms | 505 ms |
| Model readiness latency p50, measured by the client pod | 1,907 ms | 1.2 ms |
| Successful predictions per second | 1.99 | 7.94 |
| Kubelet readiness timeouts during load | 7 | 0 |

Only the inline predictor logged the slow prediction warning. At concurrency one, prediction p95 was about 503 ms
in both modes, while model readiness p50 dropped from 402 ms to 1.3 ms.

In a separate test with fresh predictor pods, the liveness timeout was shortened to one second and the client
attempted 96 predictions at concurrency eight. Three consecutive liveness timeouts triggered one container restart
for the inline predictor, and 18 of 96 requests succeeded. All 96 requests succeeded for the offloaded predictor,
with zero restarts. These tests used synthetic blocking I/O and pod-to-pod traffic in Standard mode. To measure
client behavior through Knative's queue-proxy or an ingress, repeat the comparison through that path.

#### Interpret the prediction histogram

If Prometheus scrapes the model server, compare the 95th percentile of `request_predict_seconds` per model:

```promql
histogram_quantile(
  0.95,
  sum by (le) (rate(request_predict_seconds_bucket{model_name="custom-model"}[5m]))
)
```

Fast readiness checks together with higher prediction latency can indicate worker-pool saturation. The histogram
includes both queue wait and execution time, so compare a low-concurrency run with a run above the worker count to
see whether latency grows as the pool fills. Also check downstream latency and CPU, GPU, and memory use before
changing the worker count or adding replicas.

See the [synchronous prediction offload sample](https://github.com/kserve/kserve/tree/master/docs/samples/sync-predict-offload)
for a shorter comparison that uses `curl`.
