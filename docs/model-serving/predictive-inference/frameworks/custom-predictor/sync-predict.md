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

This client uses only the Python standard library. It sends one warm-up prediction, then sends a fixed number of
requests at the requested concurrency. A background thread polls model readiness, waiting 100 ms between checks.
The output counts errors separately from the latency of successful responses:

```python title="compare.py"
import argparse
import json
import statistics
import threading
import time
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor


def timed_request(url, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        url, data=data, headers={"Content-Type": "application/json"}
    )
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=args.timeout) as response:
            response.read()
        outcome = "ok"
    except urllib.error.HTTPError as error:
        outcome = f"HTTP {error.code}"
    except urllib.error.URLError as error:
        outcome = type(error.reason).__name__
    except OSError as error:
        outcome = type(error).__name__
    return time.perf_counter() - started, outcome


def summarize(name, samples):
    outcomes = Counter(outcome for _, outcome in samples)
    milliseconds = [seconds * 1000 for seconds, outcome in samples if outcome == "ok"]
    print(f"{name}: {outcomes['ok']}/{len(samples)} successful", end="")
    if milliseconds:
        p95 = milliseconds[0]
        if len(milliseconds) > 1:
            p95 = statistics.quantiles(milliseconds, n=100, method="inclusive")[94]
        print(f", p50={statistics.median(milliseconds):.1f}ms p95={p95:.1f}ms", end="")
    errors = {outcome: count for outcome, count in outcomes.items() if outcome != "ok"}
    print(f", errors={errors}")


parser = argparse.ArgumentParser()
parser.add_argument("--url", default="http://localhost:8080")
parser.add_argument("--model", default="slow-io")
parser.add_argument("--requests", type=int, default=16)
parser.add_argument("--concurrency", type=int, default=4)
parser.add_argument("--timeout", type=float, default=10)
args = parser.parse_args()
if args.requests < 1 or args.concurrency < 1 or args.timeout <= 0:
    parser.error("--requests, --concurrency, and --timeout must be positive")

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


_, warmup = timed_request(predict_url, body)
if warmup != "ok":
    raise SystemExit(f"Warm-up failed: {warmup}")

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
successes = sum(outcome == "ok" for _, outcome in predictions)
print(f"throughput: {successes / elapsed:.2f} successful requests/s over {elapsed:.1f}s")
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
predict: 16/16 successful, p50=2012.2ms p95=2028.8ms, errors={}
readiness: 5/5 successful, p50=1912.3ms p95=1922.5ms, errors={}
throughput: 1.98 successful requests/s over 8.1s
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
predict: 16/16 successful, p50=502.9ms p95=504.5ms, errors={}
readiness: 20/20 successful, p50=1.4ms p95=1.7ms, errors={}
throughput: 7.94 successful requests/s over 2.0s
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

Port forwarding measures the model server without the ingress and queue-proxy. To measure the full serving path,
send traffic through your ingress. Validate the prediction outputs for your inputs as well as HTTP success.

Collect the same signals for both versions:

- Readiness and liveness latency during load, and probe failures and restarts from `kubectl describe pod`.
- Prediction latency at p50, p95, and p99, and throughput at the same offered load.
- Error rate, including timeouts and `queue-proxy` errors.
- CPU, memory, and accelerator usage at the highest concurrency you allow.

#### Example results on kind

At concurrency 1, predictions in the sample took about 503 ms in both modes with a 500 ms sleep.
Offloading shortened the wait for readiness because the serving process could answer the readiness request while
a worker thread waited. At concurrency 4, offloading also let four predictions make progress at the same time.

| Concurrent requests | Prediction p95, inline → offloaded | Client readiness p50, inline → offloaded | Successful predictions/s, inline → offloaded |
| ---: | ---: | ---: | ---: |
| 1 | 503 → 502 ms | 402 → 1.3 ms | 1.99 → 1.99 |
| 4 | 2,010 → 505 ms | 1,907 → 1.2 ms | 1.99 → 7.94 |

All 16 predictions succeeded in each run. At concurrency 4, the kubelet recorded seven readiness timeouts during
inline execution and zero during offloaded execution. The inline log contained the slow synchronous prediction
warning for a call that occupied the event loop for about 500 ms.

A separate run used fresh predictor pods, a one-second liveness timeout, and 96 predictions at concurrency 8:

| Signal | Inline | Offloaded |
| --- | ---: | ---: |
| Successful predictions | 18/96 | 96/96 |
| Kubelet liveness timeouts | 3 | 0 |
| Predictor container restarts | 1 | 0 |

After three consecutive timeouts, the kubelet reported `Container kserve-container failed liveness probe, will be restarted`.
The offloaded pod served all 96 predictions, with a prediction p95 of about 1,001 ms as eight requests shared four
threads. The client still measured a readiness p95 of 1.8 ms. Compare both signals when tuning worker count.

These measurements used synthetic blocking I/O and direct pod-to-pod traffic. For rollout decisions, repeat the
comparison with your model, resource limits, and production request path.

##### Repeat the kind comparison

The test used a single-node kind v0.30.0 cluster with Kubernetes v1.34.0 and the KServe v0.21.0 controller in
[Standard mode](../../../../admin-guide/kubernetes-deployment.md). Both predictors used an image containing
`model.py` above and an SDK built from [the diagnostic source commit](https://github.com/anencore94/kserve/commit/e1adb0d58222bd587792cecc6eb8bf99e69542b0).

1. Package `model.py` in an image whose entrypoint runs `python model.py`. Load it into kind with
   `kind load docker-image <image> --name <cluster>` and set `imagePullPolicy: Never` on both InferenceServices.
2. Deploy two InferenceServices, `inline` and `offload`, with the annotation
   `serving.kserve.io/deploymentMode: Standard` and one replica and one serving process each. Set
   `ASYNC_MODEL_WORKERS=4` for both, pass `args: ["--offload"]` to the offloaded container, and use identical
   resource settings. The test used one CPU per predictor and a 512 MiB memory limit.
3. Configure HTTP probes for port 8080 and path `/v1/models/slow-io`. Set both periods to one second. Use a
   one-second readiness timeout and failure threshold of one. For liveness, use a four-second initial delay,
   a five-second timeout, and a failure threshold of three.
4. Run `compare.py` from a pod with Python in the same namespace. Use each predictor's pod IP as the target so the
   load continues to reach it while it is unready. After both predictors are ready, run the following from
   your terminal, replacing `load-client` with the name of the Python pod:

   ```bash
   for concurrency in 4 1; do
     for mode in inline offload; do
       pod_ip=$(kubectl get pod -l "serving.kserve.io/inferenceservice=$mode" -o jsonpath='{.items[0].status.podIP}')
       kubectl exec -i load-client -- python - --url "http://$pod_ip:8080" \
         --requests 16 --concurrency "$concurrency" < compare.py
     done
   done
   ```

5. In the test cluster, redeploy both predictors with a one-second liveness timeout and wait for the new pods to
   become ready. Repeat the commands with concurrency 8 and 96 requests, using the new pod IPs. Record the restart
   count before and after load. Use `kubectl describe pod <pod-name>` to find probe timeouts and the
   [previous container's logs](#find-the-warning-in-the-logs) to find warnings from before a restart. Compare event
   timestamps with your load window to exclude startup failures.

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
