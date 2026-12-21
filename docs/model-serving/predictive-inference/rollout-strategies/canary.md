---
title: Canary Rollout Strategy
description: Learn how to roll out a new version of a model in Standard and Knative deployment modes.
---

# Canary Rollout Strategy

A canary rollout lets you test a new version of a model alongside the current version before promoting it. The rollout strategy depends on the deployment mode of your `InferenceService`.

## Standard Deployment Mode

Starting with KServe 0.20, you can define one or more canaries in `spec.canary`. This field is only supported for single-model serving in Standard deployment mode (formerly `RawDeployment`).

Define the stable model in `spec.predictor`. KServe creates a separate Kubernetes Deployment and Service for each entry in `spec.canary`. Each entry is a `CanarySpec` with two required fields.

- `predictor` specifies the model to deploy. Set `predictor.name` to a unique name that differs from the stable predictor's name.
- `trafficPercent` is an integer from 0 to 100. The sum of the percentages for all canaries cannot exceed 100.

In KServe 0.21 and later, `trafficPercent` sets the backend weights in the predictor's `HTTPRoute` when you use the [Kubernetes Gateway API](../../../admin-guide/kubernetes-deployment.md). KServe routes traffic only to ready canaries and sends the remaining traffic to the stable predictor. KServe does not configure this traffic split with Kubernetes Ingress.

### Replica count

By default, KServe uses `trafficPercent` to calculate the canary's share of the stable predictor's `minReplicas`. KServe rounds fractional replica counts up. If you omit `minReplicas` on the stable predictor, KServe uses 1.

For example, with `minReplicas: 4` and `trafficPercent: 25`, KServe creates one canary replica. When the canary is ready, KServe reduces the stable predictor's minimum from four replicas to three. At least one stable replica remains during the rollout.

To set the replica count directly, specify `predictor.minReplicas` on the canary. This value cannot exceed the stable predictor's `minReplicas`. For example, set `minReplicas: 1` and `trafficPercent: 0` to test a canary before sending traffic to it.

Canary predictors use a fixed number of replicas. Do not set `maxReplicas`, `scaleTarget`, `scaleMetric` or `autoScaling` on a canary predictor. Multi-node canary predictors (`workerSpec`) are not supported.

### Promotion and rollback

To promote a canary, update the stable predictor's name and model URI to match the canary and remove its entry from `spec.canary` in the same update. If the pod template is unchanged, KServe reuses the canary Deployment without restarting its pods.

To roll back before promotion, remove the canary from `spec.canary` without changing `spec.predictor`. KServe deletes the canary Deployment and Service.

See the [Standard deployment example](./canary-example.md#standard-deployment-mode) for the complete rollout.

## Knative Deployment Mode

In Knative serverless deployment mode, KServe tracks the last good revision that received 100% of the traffic. Set `spec.predictor.canaryTrafficPercent` to the percentage of traffic to route to the new revision.

When you deploy the first revision of an `InferenceService`, it receives 100% of the traffic. In step 2, the new revision receives 10% of the traffic and the `LatestRolledoutRevision` receives the remaining 90%. If the new revision is unhealthy, KServe does not route traffic to it.

![Canary Rollout Strategy Steps 1-2](./canary-steps-1-2.png)

In step 3, KServe promotes the `LatestReadyRevision` from step 2 to the `LatestRolledoutRevision`. It now receives 100% of the traffic. If you roll back, KServe routes all traffic to the `PreviousRolledoutRevision`.

![Canary Rollout Strategy Step 3](./canary-step-3.png)

See the [Knative deployment example](./canary-example.md#knative-deployment-mode) for the complete rollout.
