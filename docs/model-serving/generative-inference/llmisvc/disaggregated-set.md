---
sidebar_label: "DisaggregatedSet"
sidebar_position: 11
title: "Prefill and Decode with DisaggregatedSet"
---

# Prefill and Decode with DisaggregatedSet

KServe can manage the prefill and decode roles of an `LLMInferenceService` as
one `DisaggregatedSet` from the LeaderWorkerSet (LWS) project. This opt-in
backend rolls out both roles together during upgrades. Without it, KServe
manages the roles as separate Deployments or LeaderWorkerSets.

## Prerequisites

- Install an LWS release that provides the `DisaggregatedSet` CRD. Check with
  `kubectl get crd disaggregatedsets.disaggregatedset.x-k8s.io`.
- Enable the `disaggregatedSet` feature gate under the `llmisvc` key of the
  `inferenceservice-config` ConfigMap in the KServe controller namespace. The
  gate is off when this key is absent:

  ```yaml
  data:
    llmisvc: |-
      {"featureGates":{"disaggregatedSet":true}}
  ```

  Add this key to your existing ConfigMap; retain its other data entries.
- Configure both prefill and decode workloads on the service. If either role
  uses KEDA autoscaling, LWS v0.10.0 or newer must also provide the
  `DisaggregatedSetRoleScaler` CRD.

## Select the backend

Set `serving.kserve.io/enable-disaggregated-set: "true"` in
`spec.annotations`. The KServe prefill/decode presets already set this
annotation. To keep separate workloads while using those presets, override it
with `"false"` in the service's `spec.annotations`. The annotation alone does
not activate the backend: the feature gate and CRD are required too.

This example adapts the [CPU prefill/decode sample](https://github.com/kserve/kserve/blob/master/docs/samples/llmisvc/opt-125m-cpu/llm-inference-service-pd-facebook-opt-125m-cpu.yaml):

```yaml
apiVersion: serving.kserve.io/v1alpha2
kind: LLMInferenceService
metadata:
  name: opt-125m-pd
spec:
  annotations:
    serving.kserve.io/enable-disaggregated-set: "true"
  model:
    uri: hf://facebook/opt-125m
    name: facebook/opt-125m
  replicas: 1
  router:
    scheduler: {}
    route: {}
    gateway: {}
  template:
    containers:
      - name: main
        image: docker.io/vllm/vllm-openai-cpu:v0.23.0
        securityContext:
          runAsNonRoot: false
        env:
          - name: VLLM_CPU_KVCACHE_SPACE
            value: "1"
        resources:
          requests:
            cpu: "1"
            memory: 8Gi
          limits:
            cpu: "2"
            memory: 16Gi
  prefill:
    replicas: 1
    template:
      containers:
        - name: main
          image: docker.io/vllm/vllm-openai-cpu:v0.23.0
          securityContext:
            runAsNonRoot: false
          resources:
            requests:
              cpu: "1"
              memory: 8Gi
            limits:
              cpu: "2"
              memory: 16Gi
```

Apply the manifest, then inspect the service condition and the created set:

```bash
kubectl get llminferenceservice opt-125m-pd -o jsonpath='{.status.conditions}'
kubectl get disaggregatedsets
```

`DisaggregatedSetUsed=True` means KServe selected the backend. If requested
but unavailable, the condition is `False` with a reason such as
`FeatureGateDisabled`, `CRDNotInstalled`, `NoPrefillWorkload`, or
`RoleScalerNotInstalled`; KServe uses the separate workload backend. The
condition is absent when the backend was not requested, and it does not roll
up into `Ready`.

## Autoscaling and migration

With KEDA scaling, KServe targets each role's `DisaggregatedSetRoleScaler`
rather than a Deployment or LeaderWorkerSet. The scaler CRD is required when
either role uses KEDA. Static replicas do not need that scaler CRD.

**Plan downtime when changing the backend of an existing service.** Moving
onto or off a `DisaggregatedSet` deletes the old workloads without waiting for
the replacement pods to become ready. KServe emits a migration warning event,
and the service is unavailable until the new workloads are ready.
