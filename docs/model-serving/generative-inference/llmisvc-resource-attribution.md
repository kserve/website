---
title: "LLMInferenceService Resource Attribution"
sidebar_label: "Resource Attribution"
description: "Use Prometheus to count Pods and attribute requested CPU cores to each LLMInferenceService by UID."
---

# LLMInferenceService Resource Attribution

How many CPU cores do the containers in each [LLMInferenceService](./llmisvc/llmisvc-overview.md) request?
The KServe controller reports which service owns each Pod. Join that inventory with
container requests from kube-state-metrics to calculate a total per service.
For example, one Pod with two containers requesting 0.25 cores each and a second Pod requesting
one core add up to **1.5 requested cores**. Actual CPU consumption requires a usage metric.

## Scrape the controller securely

This example requires Prometheus Operator. It assumes the `kserve-llmisvc-resources` Helm release
in the default KServe namespace (`kserve`). The controller serves `/metrics` over HTTPS
on port `8443`, separately from vLLM and the scheduler. For other installations, see the
[controller setup guide](https://github.com/kserve/kserve/blob/master/docs/samples/metrics-and-monitoring/llmisvc-resource-attribution.md).

### Configure TLS

Obtain a server certificate chain (`metrics-tls.crt`) with the DNS SAN
`llmisvc-controller-manager-service.kserve.svc`, its private key (`metrics-tls.key`),
and the issuing CA bundle (`metrics-ca.crt`). The sample cannot verify the controller's
default ephemeral self-signed certificate.

```bash
kubectl -n kserve create secret tls kserve-llmisvc-metrics-tls \
  --cert=metrics-tls.crt --key=metrics-tls.key
kubectl -n kserve create configmap kserve-llmisvc-metrics-ca \
  --from-file=ca.crt=metrics-ca.crt
```

Save the following as `metrics-values.yaml`. Helm replaces lists even with `--reuse-values`.
If you already use any of these three lists, include their existing entries in the
corresponding lists below. Keep HTTPS enabled and specify `--metrics-cert-path` only once.

```yaml
kserve:
  llmisvc:
    controller:
      extraArgs:
        - "--metrics-cert-path=/etc/kserve/metrics-tls"
      extraVolumes:
        - name: metrics-tls
          secret:
            secretName: kserve-llmisvc-metrics-tls
      extraVolumeMounts:
        - name: metrics-tls
          mountPath: /etc/kserve/metrics-tls
          readOnly: true
```

Set `KSERVE_CHART_VERSION` to the installed chart version shown by `helm list -n kserve`.
Confirm that the chart supports these values. Wait for the rollout to succeed before scraping.

```bash
helm upgrade kserve-llmisvc-resources \
  oci://ghcr.io/kserve/charts/kserve-llmisvc-resources \
  -n kserve --version "${KSERVE_CHART_VERSION:?Set the installed chart version}" \
  --reuse-values -f metrics-values.yaml
kubectl -n kserve rollout status deployment/llmisvc-controller-manager
```

### Authorize the scraper

From the root of the KServe source tree matching your installation, apply the
[ServiceMonitor and RBAC manifest](https://github.com/kserve/kserve/blob/master/docs/samples/metrics-and-monitoring/llmisvc-controller-servicemonitor.yaml).
It grants the scraper ServiceAccount only `get` on the non-resource URL `/metrics`.

```bash
kubectl apply -f docs/samples/metrics-and-monitoring/llmisvc-controller-servicemonitor.yaml
```

Run this Bash pipeline to create or refresh the bearer token Secret. Automate renewal
before expiration. The API server determines the actual lifetime. Restrict Secret access
to the monitoring stack and the identity that rotates the token.

```bash
set -o pipefail
kubectl -n kserve create token kserve-llmisvc-metrics-scraper --duration=1h \
  | tr -d '\n' \
  | kubectl -n kserve create secret generic kserve-llmisvc-metrics-scraper-token \
      --from-file=token=/dev/stdin --dry-run=client -o yaml \
  | kubectl apply --server-side -f -
```

### Verify access and discovery

If you can impersonate the scraper, the first command should return `yes`.
Compare the monitor and namespace labels with the selectors on your Prometheus resource.

```bash
kubectl auth can-i get /metrics \
  --as=system:serviceaccount:kserve:kserve-llmisvc-metrics-scraper
kubectl -n kserve get servicemonitor kserve-llmisvc-controller --show-labels
kubectl get namespace kserve --show-labels
kubectl get prometheus -A
```

Set `PROMETHEUS_NAMESPACE` and `PROMETHEUS_NAME` from the last command's output.

```bash
kubectl -n "$PROMETHEUS_NAMESPACE" get prometheus "$PROMETHEUS_NAME" -o yaml
```

Check that `spec.serviceMonitorSelector` matches the monitor and
`spec.serviceMonitorNamespaceSelector` includes `kserve`. Keep the monitor's
`honorLabels: true` and leave `spec.overrideHonorLabels` disabled so `namespace` and
`pod` identify the workload. In the Prometheus **Targets** page, confirm that the
`llmisvc-controller-manager-service` target is **UP**.

## Check inventory health

Start with Prometheus `up` for the controller target. A successful scrape can still
return an incomplete inventory. Check both controller gauges before interpreting a total.

| Gauge | Labels | Interpretation |
| --- | --- | --- |
| `kserve_llminferenceservice_pod_inventory_up` | None from KServe | `1` means collection succeeded, even if the inventory is empty. A cache that has not synced, a failed list or an owner read error can produce `0`. |
| `kserve_llminferenceservice_pod_inventory_owner_available` | `owner_kind`, `reason` | For each of `LeaderWorkerSet` and `DisaggregatedSet`, `1` means `available` and `0` means `api_unavailable` at controller startup. |

If the service list fails, the controller can repeat the last successful service inventory.
It reports only Pod ownership verified during the current scrape. A failed owner lookup
can therefore leave a partial set of Pods. If an optional owner API was unavailable
and you need that owner kind, install the API and restart the controller. Check the gauge even when
inventory collection succeeds.

## Identify services and Pods

Both information gauges have value `1`. The labels carry the identity.

| Gauge | Built-in labels |
| --- | --- |
| `kserve_llminferenceservice_info` | `namespace`, `name`, `llmisvc_uid`, `accelerator`, `model_name`, `model_uri` |
| `kserve_llminferenceservice_pod_info` | `namespace`, `llmisvc_name`, `llmisvc_uid`, `component`, `role`, `pod`, `pod_uid` |

The service gauge excludes services marked for deletion or forced to stop. The Pod
gauge follows Kubernetes controller owner references to a service and checks UIDs
along the way. Keep the `app.kubernetes.io/part-of=llminferenceservice` label on
managed Pods. A Pod without a resolvable owner chain is omitted. The Pod labels
`app.kubernetes.io/component` and `llm-d.ai/role` supply `component` and `role`.
Missing values appear as empty strings.

### Add an observability label

Add a label to the service's metadata to group both information gauges by team.

```yaml
metadata:
  labels:
    observability.serving.kserve.io/team-id: search
```

This produces `team_id="search"`. The controller removes the prefix, replaces dots
and hyphens with underscores, and prepends an underscore to a leading digit.
It drops all keys that normalize to the same name. It also skips names starting
with `__`, built-in labels of either gauge, and `job`, `instance`, `service` and `endpoint`.

By default, the controller exports the first eight eligible names per service in
sorted order. Set `LLMISVC_OBSERVABILITY_LABEL_LIMIT` on the controller to change
the limit. Zero disables these extra labels. Invalid or negative values fall back to eight.

## Attribute resources with PromQL

First, configure Prometheus to [scrape the controller](#scrape-the-controller-securely).
For the CPU query, also scrape kube-state-metrics and keep the `namespace`, `pod`,
`uid` and `container` labels on `kube_pod_container_resource_requests`.
Both sources must be available to the same PromQL query.

These examples assume one cluster. For multiple clusters, preserve a common cluster
label in every aggregation and matching key. Use UIDs throughout because Kubernetes
can reuse service and Pod names after deletion.

### Count Pods for active services

Collapse duplicate controller scrapes with `group`. The `and` operator keeps only
Pods whose service UID appears in the active service inventory. Matching on the UID
also avoids the difference between `name` and `llmisvc_name`.

```promql
count by (namespace, llmisvc_name, llmisvc_uid) (
  group by (namespace, llmisvc_name, llmisvc_uid, pod_uid) (
    kserve_llminferenceservice_pod_info
  )
  and on (namespace, llmisvc_uid) kserve_llminferenceservice_info
)
```

An active service with no matching Pods has no output series. If no Pods match
any active service, the query returns an empty result instead of `0`.

### Check for conflicting owners

Run this check before joining resource requests. An empty result is expected.
Each returned Pod has more than one service identity for the same Pod UID.
Inspect the controller targets and owner labels before using the totals.

```promql
count by (namespace, pod, pod_uid) (
  group by (namespace, pod, pod_uid, llmisvc_name, llmisvc_uid) (
    kserve_llminferenceservice_pod_info
  )
) > 1
```

### Sum CPU requests by service

The query sums CPU requests only for containers that match the Pod inventory.
It excludes init container requests and Pod overhead, so the total can differ
from the effective Pod requests used for scheduling. For the scheduler's view,
[kube-state-metrics](https://github.com/kubernetes/kube-state-metrics/blob/main/docs/metrics/workload/pod-metrics.md)
recommends `kube_pod_resource_request` from kube-scheduler. That metric lacks
the `uid` label required by this join.

The query copies KServe's `pod_uid` into `uid` so that a replacement Pod cannot
inherit the old Pod's requests. The left side takes one value per container across duplicate
scrapes, assuming replicas report the same request. The right side must have
one owner per Pod. `group_left` carries the service identity to each container.

```promql
sum by (namespace, llmisvc_name, llmisvc_uid) (
  max by (namespace, pod, uid, container) (
    kube_pod_container_resource_requests{resource="cpu", unit="core", uid!=""}
  )
  * on (namespace, pod, uid) group_left (llmisvc_name, llmisvc_uid)
    label_replace(
      group by (namespace, pod, pod_uid, llmisvc_name, llmisvc_uid) (
        kserve_llminferenceservice_pod_info
      ),
      "uid", "$1", "pod_uid", "(.+)"
    )
)
```

This total includes all matched Pods, including those of a managed scheduler.
Unlike the active-service count, it does not filter by the service gauge.

## Troubleshooting

### Workload labels are missing

If you see `exported_namespace` or `exported_pod`, check the monitor's label handling
and exclude the controller from duplicate scrape jobs.

### The CPU query returns no data

Compare the raw `uid` and `pod_uid` values and check the inventory gauges.
An unmatched series drops out of the join. Missing data does not imply a zero request.

### Prometheus reports many-to-many matching

Check for conflicting owners and missing cluster labels. Deduplicating identical
scrapes cannot resolve two different service UIDs for the same Pod.
