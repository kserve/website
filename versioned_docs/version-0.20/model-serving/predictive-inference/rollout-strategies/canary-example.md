---
title: Canary Rollout Example
description: Example of implementing canary rollout strategy with KServe InferenceService
---

# Canary Rollout Example

## Standard Deployment Mode

In this example, you deploy the Iris model with a canary named `v2`. The stable and canary predictors load the same sample model from different storage locations.

Before you begin, [install KServe in Standard deployment mode](../../../admin-guide/kubernetes-deployment.md) and [create the `kserve-test` namespace](../../../getting-started/predictive-first-isvc.md#1-create-a-namespace).

If you use Helm, [install the default serving runtimes](../../../install/kserve-install.md#install-clusterservingruntimes-1) after the KServe controller is ready.

### Deploy the stable and canary models

This example disables autoscaling and sets `minReplicas` to 4 on the stable predictor. Save the following `InferenceService` as `sklearn-canary.yaml`.

```yaml
apiVersion: serving.kserve.io/v1beta1
kind: InferenceService
metadata:
  name: sklearn-canary
  namespace: kserve-test
  annotations:
    serving.kserve.io/deploymentMode: "Standard"
    serving.kserve.io/autoscalerClass: "none"
spec:
  predictor:
    minReplicas: 4
    model:
      modelFormat:
        name: sklearn
      storageUri: "gs://kfserving-examples/models/sklearn/1.0/model"
      resources:
        requests:
          cpu: 100m
          memory: 512Mi
        limits:
          cpu: "1"
          memory: 1Gi
  canary:
    - trafficPercent: 25
      predictor:
        name: v2
        model:
          name: kserve-container
          modelFormat:
            name: sklearn
          storageUri: "gs://kfserving-examples/models/sklearn/1.0/model-2"
```

Apply the `InferenceService` and wait for the canary to become ready.

```bash
kubectl apply -f sklearn-canary.yaml
kubectl wait -n kserve-test --for=condition=CanaryPredictorReady isvc/sklearn-canary --timeout=300s
```

### Check the canary status

```bash
kubectl get isvc sklearn-canary -n kserve-test -o jsonpath='{.status.canaryStatuses}{"\n"}'
kubectl get deployments -n kserve-test -l serving.kserve.io/inferenceservice=sklearn-canary
```

The `status.canaryStatuses` list shows the `name`, `ready` and `trafficPercent` fields for each canary. The `CanaryPredictorReady` condition is `True` when all canary Deployments have at least one available replica.

Once both Deployments are ready, you should see three replicas of `sklearn-canary-predictor` and one replica of `sklearn-canary-v2-predictor`. In KServe 0.20, the 25% setting controls the replica count. To test `v2`, send requests directly to its Service.

### Run a prediction against the canary

To send a request directly to the canary, forward a local port to its Service.

```bash
kubectl port-forward -n kserve-test svc/sklearn-canary-v2-predictor 8080:80
```

In another terminal, send a prediction request.

```bash
curl -H "Content-Type: application/json" \
  -d '{"instances": [[6.8, 2.8, 4.8, 1.4]]}' \
  http://localhost:8080/v1/models/sklearn-canary:predict
```

The canary should return `{"predictions": [1]}`. Stop port forwarding with `Ctrl+C`, then either [promote the canary](#promote-the-canary-predictor) or [roll back to the stable predictor](#roll-back-to-the-stable-predictor).

The following patches use `canary: []` because this example has only one canary. If you have multiple canaries, keep the other entries in `spec.canary`.

After applying either patch, use `kubectl get isvc,deployments -n kserve-test` to check that `sklearn-canary` is ready and the remaining Deployment has four ready replicas.

### Promote the canary predictor

To promote `v2`, update `spec.predictor.name` and `spec.predictor.model.storageUri` to match the canary. Remove the canary entry in the same update. Save the following merge patch as `promote.yaml`.

```yaml
spec:
  predictor:
    name: v2
    model:
      storageUri: "gs://kfserving-examples/models/sklearn/1.0/model-2"
  canary: []
```

```bash
kubectl patch isvc sklearn-canary -n kserve-test --type=merge --patch-file promote.yaml
```

KServe reuses the `sklearn-canary-v2-predictor` Deployment without restarting the existing canary pod. It scales the Deployment to four replicas and removes the old stable Deployment and Service.

Requests through the Gateway can fail while the route still references the old Service. Wait for the `InferenceService` to become ready before sending requests.

### Roll back to the stable predictor

To roll back before promotion, remove the canary entry and leave `spec.predictor` unchanged. Save the following merge patch as `rollback.yaml`.

```yaml
spec:
  canary: []
```

```bash
kubectl patch isvc sklearn-canary -n kserve-test --type=merge --patch-file rollback.yaml
```

KServe deletes the `sklearn-canary-v2-predictor` Deployment and Service and restores the stable Deployment to four replicas.

### Delete the InferenceService

```bash
kubectl delete isvc sklearn-canary -n kserve-test
```

## Knative Deployment Mode

### Prerequisites

Configure `kubectl` to use a cluster with [KServe installed in Knative mode](../../../admin-guide/serverless/serverless.md).

### Create the InferenceService

Complete steps 1-3 in the [First Inference Service](../../../getting-started/predictive-first-isvc.md) tutorial to create the `kserve-test` namespace and deploy the `sklearn-iris` model.

After rolling out the first model, 100% traffic goes to the initial model with service revision 1.

Run `kubectl get isvc sklearn-iris -n kserve-test` to see the percentage of traffic routed to the latest revision in the `LATEST` column.

```bash
NAME           URL                                         READY   PREV   LATEST   PREVROLLEDOUTREVISION                   LATESTREADYREVISION                      AGE
sklearn-iris   http://sklearn-iris.kserve-test.example.com True           100                              sklearn-iris-predictor-default-00001   46s
```

### Update the InferenceService with the canary rollout strategy

Add the `canaryTrafficPercent` field to the predictor component and update the `storageUri` to use a new/updated model.

```yaml
apiVersion: "serving.kserve.io/v1beta1"
kind: "InferenceService"
metadata:
  name: "sklearn-iris"
  namespace: kserve-test
spec:
  predictor:
    model:
      modelFormat:
        name: sklearn
      storageUri: "gs://kfserving-examples/models/sklearn/1.0/model-2"
      resources:
        requests:
          cpu: 100m
          memory: 256Mi
        limits:
          cpu: 100m
          memory: 256Mi
    canaryTrafficPercent: 10
```

After rolling out the canary model, traffic is split between the latest ready revision 2 and the previously rolled out revision 1.

```bash
kubectl get isvc sklearn-iris -n kserve-test
```

:::tip[Expected Output]

```
NAME           URL                                         READY   PREV   LATEST   PREVROLLEDOUTREVISION                   LATESTREADYREVISION                      AGE
sklearn-iris   http://sklearn-iris.kserve-test.example.com True    90     10       sklearn-iris-predictor-default-00001   sklearn-iris-predictor-default-00002   9m19s
```

:::

Check the running pods, you should now see port two pods running for the old and new model and 10% traffic is routed to the new model. Notice revision 1 contains `default-0001` in its name, while revision 2 contains `default-0002`.

```bash
kubectl get pods -n kserve-test
```

:::tip[Expected Output]

```
NAME                                                              READY   STATUS      RESTARTS   AGE
sklearn-iris-predictor-default-00001-deployment-66c5f5b8d5-gmfvj   2/2     Running     0          11m
sklearn-iris-predictor-default-00002-deployment-5bd9ff46f8-shtzd   2/2     Running     0          12m
```

:::

### Run a prediction

Follow the next two steps ([Determine the ingress IP and ports](../../../getting-started/predictive-first-isvc.md#4-determine-the-ingress-ip-and-ports) and [Perform inference](../../../getting-started/predictive-first-isvc.md#5-perform-inference)) in the [First Inference Service](../../../getting-started/predictive-first-isvc.md) tutorial.

Send more requests to the `InferenceService` to observe the 10% of traffic that routes to the new revision.

### Promote the canary model

If the canary model is healthy/passes your tests, you can promote it by removing the `canaryTrafficPercent` field and re-applying the `InferenceService` custom resource.

```yaml
apiVersion: "serving.kserve.io/v1beta1"
kind: "InferenceService"
metadata:
  name: "sklearn-iris"
  namespace: kserve-test
spec:
  predictor:
    model:
      modelFormat:
        name: sklearn
      storageUri: "gs://kfserving-examples/models/sklearn/1.0/model-2"
      resources:
        requests:
          cpu: 100m
          memory: 256Mi
        limits:
          cpu: 100m
          memory: 256Mi
```

Now all traffic goes to the revision 2 for the new model.

```bash
kubectl get isvc sklearn-iris -n kserve-test
```
:::tip[Expected Output]

```
NAME           URL                                         READY   PREV   LATEST   PREVROLLEDOUTREVISION   LATESTREADYREVISION                      AGE
sklearn-iris   http://sklearn-iris.kserve-test.example.com True           100                              sklearn-iris-predictor-default-00002   17m
```

:::

The pods for revision generation 1 automatically scales down to 0 as it is no longer getting the traffic.

```bash
kubectl get pods -n kserve-test -l serving.kserve.io/inferenceservice=sklearn-iris
```
:::tip[Expected Output]

```
NAME                                                           READY   STATUS        RESTARTS   AGE
sklearn-iris-predictor-default-00001-deployment-66c5f5b8d5-gmfvj   1/2     Terminating   0          17m
sklearn-iris-predictor-default-00002-deployment-5bd9ff46f8-shtzd   2/2     Running       0          15m
```

:::

### Rollback and pin the previous model

You can pin the previous model (model v1, for example) by setting the `canaryTrafficPercent` to 0 for the current model (model v2, for example). This rolls back from model v2 to model v1 and decreases model v2's traffic to zero.

Apply the custom resource to set model v2's traffic to 0%.

```yaml
apiVersion: "serving.kserve.io/v1beta1"
kind: "InferenceService"
metadata:
  name: "sklearn-iris"
  namespace: kserve-test
spec:
  predictor:
    model:
      modelFormat:
        name: sklearn
      storageUri: "gs://kfserving-examples/models/sklearn/1.0/model-2"
      resources:
        requests:
          cpu: 100m
          memory: 256Mi
        limits:
          cpu: 100m
          memory: 256Mi
    canaryTrafficPercent: 0
```

Check the traffic split, now 100% traffic goes to the previous good model (model v1) for revision generation 1.

```bash
kubectl get isvc sklearn-iris -n kserve-test
```
:::tip[Expected Output]

```
NAME           URL                                         READY   PREV   LATEST   PREVROLLEDOUTREVISION                   LATESTREADYREVISION                      AGE
sklearn-iris   http://sklearn-iris.kserve-test.example.com True    100    0        sklearn-iris-predictor-default-00001   sklearn-iris-predictor-default-00002   18m
```

:::

The pods for previous revision (model v1) now routes 100% of the traffic to its pods while the new model (model v2) routes 0% traffic to its pods.

```bash
kubectl get pods -n kserve-test -l serving.kserve.io/inferenceservice=sklearn-iris
```
:::tip[Expected Output]

```
NAME                                                           READY   STATUS            RESTARTS   AGE
sklearn-iris-predictor-default-00001-deployment-66c5f5b8d5-gmfvj   1/2     Running       0          35s
sklearn-iris-predictor-default-00002-deployment-5bd9ff46f8-shtzd   2/2     Running       0          16m
```

:::

### Route traffic using a tag

You can enable tag based routing by adding the annotation `serving.kserve.io/enable-tag-routing`, so traffic can be explicitly routed to the canary model (model v2) or the old model (model v1) via a tag in the request URL.

Apply model v2 with `canaryTrafficPercent: 10` and `serving.kserve.io/enable-tag-routing: "true"`.

```yaml
apiVersion: "serving.kserve.io/v1beta1"
kind: "InferenceService"
metadata:
  name: "sklearn-iris"
  namespace: kserve-test
  annotations:
    serving.kserve.io/enable-tag-routing: "true"
spec:
  predictor:
    model:
      modelFormat:
        name: sklearn
      storageUri: "gs://kfserving-examples/models/sklearn/1.0/model-2"
      resources:
        requests:
          cpu: 100m
          memory: 256Mi
        limits:
          cpu: 100m
          memory: 256Mi
    canaryTrafficPercent: 10
```

Check the InferenceService status to get the canary and previous model URL.

```bash
kubectl get isvc sklearn-iris -n kserve-test -o jsonpath='{.status.components.predictor}' | jq
```

The output should look like:

:::tip[Expected Output]

```json
{
  "grpcUrl": "grpc://sklearn-iris-predictor-default.kserve-test.svc.cluster.local:80",
  "latestReadyRevision": "sklearn-iris-predictor-default-00003",
  "latestRolledoutRevision": "sklearn-iris-predictor-default-00001",
  "previousRolledoutRevision": "",
  "restUrl": "http://sklearn-iris-predictor-default.kserve-test.svc.cluster.local",
  "traffic": [
    {
      "latestRevision": false,
      "percent": 90,
      "revisionName": "sklearn-iris-predictor-default-00001",
      "tag": "prev",
      "url": "http://prev-sklearn-iris-predictor-default.kserve-test.example.com"
    },
    {
      "latestRevision": true,
      "percent": 10,
      "revisionName": "sklearn-iris-predictor-default-00003",
      "tag": "latest",
      "url": "http://latest-sklearn-iris-predictor-default.kserve-test.example.com"
    }
  ],
  "url": "http://sklearn-iris-predictor-default.kserve-test.example.com"
}
```

:::

Since we updated the annotation on the `InferenceService`, model v2 now corresponds to `sklearn-iris-predictor-default-00003`.

You can now send the request explicitly to the new model or the previous model by using the tag in the request URL. Use the curl command from [Perform inference](../../../getting-started/predictive-first-isvc.md#5-perform-inference) and add `latest-` or `prev-` to the model name to send a tag based request.

For example, set the model name and use the following commands to send traffic to each service based on the `latest` or `prev` tag.

```bash
MODEL_NAME=sklearn-iris
```

curl the latest revision:

```bash
curl -v -H "Host: latest-${MODEL_NAME}-predictor-default.kserve-test.example.com" -H "Content-Type: application/json" http://${INGRESS_HOST}:${INGRESS_PORT}/v1/models/$MODEL_NAME:predict -d @./iris-input.json
```

or curl the previous revision:

```bash
curl -v -H "Host: prev-${MODEL_NAME}-predictor-default.kserve-test.example.com" -H "Content-Type: application/json" http://${INGRESS_HOST}:${INGRESS_PORT}/v1/models/$MODEL_NAME:predict -d @./iris-input.json
```
