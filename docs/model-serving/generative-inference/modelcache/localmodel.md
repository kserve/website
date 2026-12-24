---
title: Model Cache
description: Improve InferenceService startup time by caching models locally on Kubernetes nodes
---

# KServe Local Model Cache

## Overview

By caching LLM models locally, the `InferenceService` startup time can be greatly improved. For deployments with more than one replica,
the local persistent volume can serve multiple pods with the warmed up model cache.

This feature introduces the following custom resources:

- `LocalModelCache` - Cluster-scoped resource that specifies which model from persistent storage to cache on local storage of the Kubernetes node. Cached models are available to `InferenceService` resources in any namespace.
- `LocalModelNamespaceCache` - Namespace-scoped variant of `LocalModelCache`. Cached models are only available to `InferenceService` resources within the same namespace, enabling multi-tenancy and isolation.
- `LocalModelNodeGroup` - Manages the node group for caching the models and the local persistent storage
- `LocalModelNode` - Tracks the status of the models cached on a given local node

In this guide, we demonstrate how you can cache models using Kubernetes nodes' local disk NVMe volumes from the Hugging Face hub.
Starting with KServe v0.22, a `LocalModelNamespaceCache` can also import a model once onto a [shared PVC](#shared-pvc-import) instead of copying it to each node.

## Prerequisites

- A Kubernetes cluster with [KServe installed](../../../getting-started/quickstart-guide.md)
- Administrator access to the cluster
- Nodes with NVMe storage available (node-local mode only)
- Access to [Hugging Face hub](https://huggingface.co/) (and a token if working with gated models)
- [Storage class](https://kubernetes.io/docs/concepts/storage/storage-classes/) that supports local volumes (`local-storage`) and sufficient node disk (node-local mode only)
- An RWX-capable StorageClass and a pre-created PVC (shared-PVC mode only)

## Enable Local Model Cache

By default, model caching is disabled in KServe. To enable it, you need to set the `enabled` field to `true` in the `localModel` section of the `inferenceservice-config` ConfigMap.

```bash
kubectl edit configmap inferenceservice-config -n kserve
```

```yaml title="inferenceservice-config.yaml" {3}
localModel: |-
  {
    "enabled": true,
    "jobNamespace": "kserve-localmodel-jobs",
    "defaultJobImage" : "kserve/storage-initializer:latest",
    "fsGroup": 1000,
    "localModelAgentImage": "kserve/kserve-localmodelnode-agent:latest",
    "localModelAgentCpuRequest": "100m",
    "localModelAgentMemoryRequest": "200Mi",
    "localModelAgentCpuLimit": "100m",
    "localModelAgentMemoryLimit": "300Mi"
  }
```

## Configure Credentials for Model Downloads

Before creating a `LocalModelCache` or `LocalModelNamespaceCache` resource, you need to configure credentials so that download jobs can access the model repository (e.g., a gated Hugging Face model or a private S3 bucket).

For `nodeGroups` caches, download jobs run in the namespace configured by the `jobNamespace` value in the `inferenceservice-config` ConfigMap (default: `kserve-localmodel-jobs`). Shared-PVC import Jobs instead run in the cache's own namespace.

Secrets and ServiceAccounts must exist in the namespace where the Job runs. For shared-PVC imports, this includes the `imagePullSecrets` secret used for OCI sources.

KServe provides two ways to configure download credentials. Both are fully supported and can coexist.

:::info[Precedence]
If a matching `ClusterStorageContainer` with `workloadType: localModelDownloadJob` exists, it takes precedence over inline credential fields on the cache resource.
:::

### Option A: Inline Credentials on the Cache Resource

You can specify credentials directly on the `LocalModelCache` (or `LocalModelNamespaceCache`) resource using the same patterns as `InferenceService`. This approach eliminates the need for a separate `ClusterStorageContainer`.

The download job container spec (image, CPU/memory requests and limits) is derived from the `storageInitializer` section of the `inferenceservice-config` ConfigMap.

#### Using `serviceAccountName`

Reference a ServiceAccount that has secrets attached containing storage credentials:

```yaml title="hf-secret.yaml"
apiVersion: v1
kind: Secret
metadata:
  name: hf-secret
  namespace: kserve-localmodel-jobs
type: Opaque
stringData:
  HF_TOKEN: xxxx # fill in the hf hub token
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: hf-downloader
  namespace: kserve-localmodel-jobs
secrets:
  - name: hf-secret
```

Then reference the ServiceAccount in the cache resource:

```yaml title="local-model-cache-sa.yaml"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelCache
metadata:
  name: meta-llama3-8b-instruct
spec:
  sourceModelUri: "hf://meta-llama/meta-llama-3-8b-instruct"
  modelSize: 10Gi
  nodeGroups:
    - workers
  serviceAccountName: hf-downloader
```

#### Using `storage.key`

Reference a specific key in the `storage-config` secret:

```yaml title="storage-config-secret.yaml"
apiVersion: v1
kind: Secret
metadata:
  name: storage-config
  namespace: kserve-localmodel-jobs
type: Opaque
stringData:
  hf-credentials: |
    {
      "type": "hf",
      "token": "<your-hf-token>"
    }
```

```yaml title="local-model-cache-storage-key.yaml"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelCache
metadata:
  name: meta-llama3-8b-instruct
spec:
  sourceModelUri: "hf://meta-llama/meta-llama-3-8b-instruct"
  modelSize: 10Gi
  nodeGroups:
    - workers
  storage:
    key: hf-credentials
```

#### Using `storage.parameters`

Provide additional storage parameters inline, for example to specify an S3 region:

```yaml title="local-model-cache-s3.yaml"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelCache
metadata:
  name: s3-model
spec:
  sourceModelUri: "s3://mybucket/mymodel"
  modelSize: 5Gi
  nodeGroups:
    - workers
  storage:
    key: my-s3-key
    parameters:
      type: s3
      region: us-west-2
```

### Option B: ClusterStorageContainer

You can create a `ClusterStorageContainer` resource with `workloadType: localModelDownloadJob` to define the download container spec and credentials. This is useful when you want to centrally manage the download container image, resource limits, and credentials for all model cache download jobs matching a URI prefix.

#### Create the HF Hub token secret

Create the secret in the download job namespace (`kserve-localmodel-jobs` by default). The controller injects credentials from this namespace into download jobs, so the secret must exist there before you create a cache resource.

```yaml title="hf-secret.yaml"
apiVersion: v1
kind: Secret
metadata:
  name: hf-secret
  namespace: kserve-localmodel-jobs
type: Opaque
stringData:
  HF_TOKEN: xxxx # fill in the hf hub token
```

#### Create the HF Hub cluster storage container

```yaml title="hf-cluster-storage-container.yaml"
apiVersion: "serving.kserve.io/v1alpha1"
kind: ClusterStorageContainer
metadata:
  name: hf-hub
spec:
  container:
    name: storage-initializer
    image: kserve/storage-initializer:latest
    env:
    - name: HF_TOKEN
      valueFrom:
        secretKeyRef:
          name: hf-secret
          key: HF_TOKEN
          optional: false
    resources:
      requests:
        memory: 2Gi
        cpu: "1"
      limits:
        memory: 4Gi
        cpu: "1"
  supportedUriFormats:
    - prefix: hf://
  workloadType: localModelDownloadJob
```

## Create the LocalModelNodeGroup

Create the `LocalModelNodeGroup` using a local persistent volume with the specified local NVMe volume path:

- Set the `storageClassName` to `local-storage`
- Specify `nodeAffinity` to select which nodes to use for model caching
- Specify the local path on PV for model caching

:::warning[Critical: `local.path` must match the agent DaemonSet `hostPath`]
The `local.path` in the `persistentVolumeSpec` below specifies the **host directory** where models are stored.
This path **must match** the `hostPath` configured in the `kserve-localmodelnode-agent` DaemonSet.

- **Helm installs**: The default DaemonSet `hostPath` is `/mnt/models` (configured via the `kserve.localmodel.agent.hostPath` Helm value).
- **Kustomize installs**: The default DaemonSet `hostPath` is `/models` (hard-coded in `config/localmodelnodes/manager.yaml`).

If these paths do not match, the agent will not detect downloaded models and will repeatedly create duplicate download jobs.
You can check the current DaemonSet `hostPath` with:

```bash
kubectl get daemonset kserve-localmodelnode-agent -n kserve -o jsonpath='{.spec.template.spec.volumes[?(@.name=="models")].hostPath.path}'
```
:::

```yaml title="local-model-node-group.yaml"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelNodeGroup
metadata:
  name: workers
spec:
  storageLimit: 1.7T
  persistentVolumeClaimSpec:
    accessModes:
      - ReadWriteOnce
    resources:
      requests:
        storage: 1700G
    storageClassName: local-storage
    volumeMode: Filesystem
  persistentVolumeSpec:
    accessModes:
      - ReadWriteOnce
    volumeMode: Filesystem
    capacity:
      storage: 1700G
    local:
      path: /mnt/models  # Must match the agent DaemonSet hostPath (default: /mnt/models for Helm installs)
    storageClassName: local-storage
    nodeAffinity:
      required:
        nodeSelectorTerms:
          - matchExpressions:
              - key: nvidia.com/gpu-product
                operator: In
                values:
                  - NVIDIA-A100-SXM4-80GB
```

:::tip[Using a custom path (e.g., a fast NVMe disk)]
If your fast storage is mounted at a different host path (e.g., `/mnt/nvme/models`), you must update **both**:

1. The `local.path` in your `LocalModelNodeGroup` (shown above)
2. The DaemonSet `hostPath` -- for Helm installs, set `kserve.localmodel.agent.hostPath` in your Helm values; for Kustomize installs, edit `config/localmodelnodes/manager.yaml`

Additionally, because Kubernetes `hostPath` volumes do **not** honor `fsGroup`, you must ensure the host directory is owned by UID/GID 1000 (the user the agent and storage-initializer run as):

```bash
# On each worker node where models will be cached:
sudo chown -R 1000:1000 /mnt/nvme/models
```

Without this, the download jobs and storage-initializer will fail with permission errors.
:::

The `kserve-localmodelnode-agent` DaemonSet is installed in the `kserve` namespace together with the Local Model components: Helm installs it through the `kserve-localmodel-resources` chart, while `config/localmodels` includes the Kustomize resources from `config/localmodelnodes`. Its pods are scheduled from the DaemonSet pod template, independently of the `nodeAffinity` in the `LocalModelNodeGroup` PV spec. When a `LocalModelCache` or `LocalModelNamespaceCache` references a node group, the controller creates `LocalModelNode` resources for Ready nodes matching that PV affinity, and the agent pods running on those nodes manage the local model cache lifecycle.

:::info[DaemonSet scheduling]
The agent DaemonSet determines **which nodes** it runs on based on its `nodeSelector` and/or `affinity` settings, which are separate from the `nodeAffinity` in the `LocalModelNodeGroup` PV spec:

- **Helm installs**: By default, the DaemonSet has `nodeSelector: kserve/localmodel: worker`, injected from the `kserve.localmodelnode.controller.nodeSelector` Helm value. To change its scheduling, set `kserve.localmodelnode.controller.nodeSelector`, `kserve.localmodelnode.controller.affinity`, or `kserve.localmodelnode.controller.tolerations`. The legacy `kserve.localmodel.agent.nodeSelector` and `kserve.localmodel.agent.affinity` values have no effect since chart v0.17.
- **Kustomize installs**: The DaemonSet has a hard-coded `nodeSelector: kserve/localmodel: worker`.

With the default scheduling settings of both install methods, you must label your target nodes explicitly:

```bash
kubectl label node <node-name> kserve/localmodel=worker
```

The `nodeAffinity` in the `LocalModelNodeGroup` PV spec controls which nodes the **controller** creates `LocalModelNode` resources for, but the agent DaemonSet must also be running on those nodes to process them.
:::

```bash
kubectl get daemonset -n kserve kserve-localmodelnode-agent
```


:::tip[Expected Output]

```bash
NAME                           DESIRED   CURRENT   READY   UP-TO-DATE   AVAILABLE   NODE SELECTOR              AGE
kserve-localmodelnode-agent    1         1         1       1            1           kserve/localmodel=worker   5d17h
```
:::

## Create the LocalModelCache

Create the `LocalModelCache` to specify the source model storage URI to pre-download the models to local NVMe volumes for warming up the cache:

- `sourceModelUri` - The model persistent storage location where to download the model for local cache 
- `nodeGroups` - Specify which nodes to cache the model
- `serviceAccountName` *(optional)* - ServiceAccount for credential lookup (see [Configure Credentials](#configure-credentials-for-model-downloads))
- `storage` *(optional)* - Storage key and parameters for credential configuration (see [Configure Credentials](#configure-credentials-for-model-downloads))

```yaml title="local-model-cache.yaml"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelCache
metadata:
  name: meta-llama3-8b-instruct
spec:
  sourceModelUri: 'hf://meta-llama/meta-llama-3-8b-instruct'
  modelSize: 10Gi
  nodeGroups:
    - workers
```

After the `LocalModelCache` is created, KServe creates download jobs on each node in the group to cache the model in local storage.

```bash
kubectl get jobs meta-llama3-8b-instruct-kind-worker -n kserve-localmodel-jobs
```

:::tip[Expected Output]

```bash
NAME                                       STATUS     COMPLETIONS   DURATION   AGE
meta-llama3-8b-instruct-gptq-kind-worker   Complete   1/1           4m21s      5d17h
```
:::

The download job is created using the provisioned PV/PVC:
```bash
kubectl get pvc meta-llama3-8b-instruct -n kserve-localmodel-jobs 
```

:::tip[Expected Output]

```bash
NAME                      STATUS   VOLUME                             CAPACITY   ACCESS MODES   STORAGECLASS    VOLUMEATTRIBUTESCLASS   AGE
meta-llama3-8b-instruct   Bound    meta-llama3-8b-instruct-download   10Gi       RWO            local-storage   <unset>                 9h
```
:::

## Check the LocalModelCache Status

`LocalModelCache` shows the model download status for each node in the group:

```bash
kubectl get localmodelcache meta-llama3-8b-instruct -oyaml
```

```yaml title="LocalModelCache Status"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelCache
metadata:
  name: meta-llama3-8b-instruct-gptq
spec:
  modelSize: 10Gi
  nodeGroup: workers
  sourceModelUri: hf://meta-llama/meta-llama-3-8b-instruct
status:
  copies:
    available: 1
    total: 1
  nodeStatus:
    kind-worker: NodeDownloaded
```

`LocalModelNode` shows the model download status of each model expected to cache on the given node:

```bash
kubectl get localmodelnode kind-worker -oyaml
```

:::tip[Expected Output]

```yaml
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelNode
metadata:
  name: kind-worker
spec:
  localModels:
    - modelName: meta-llama3-8b-instruct
      sourceModelUri: hf://meta-llama/meta-llama-3-8b-instruct
status:
  modelStatus:
    meta-llama3-8b-instruct: ModelDownloaded
```
:::

## Deploy InferenceService using the LocalModelCache

Finally, you can deploy LLMs with an `InferenceService` using the local model cache if the model has been previously cached
using the `LocalModelCache` resource. The key is to match the model storage URI between your `InferenceService` and `LocalModelCache` resource.

```yaml title="inferenceservice.yaml"
apiVersion: serving.kserve.io/v1beta1
kind: InferenceService
metadata:
  name: huggingface-llama3
spec:
  predictor:
    model:
      modelFormat:
        name: huggingface
      args:
        - --model_name=llama3
      storageUri: hf://meta-llama/meta-llama-3-8b-instruct
      resources:
        limits:
          cpu: "6"
          memory: 24Gi
          nvidia.com/gpu: "1"
        requests:
          cpu: "6"
          memory: 24Gi
          nvidia.com/gpu: "1"
```

You can deploy the InferenceService with:

```bash
kubectl apply -f inferenceservice.yaml
```

## Namespace-Scoped Model Cache (`LocalModelNamespaceCache`)

The `LocalModelCache` resource is cluster-scoped, making cached models available to `InferenceService` resources in any namespace.
For workloads that require multi-tenancy or isolation, KServe provides `LocalModelNamespaceCache` -- a namespace-scoped variant
that restricts cached models to `InferenceService` resources within the same namespace.

### Cluster-Scoped vs Namespace-Scoped

| | `LocalModelCache` | `LocalModelNamespaceCache` |
|---|---|---|
| **Scope** | Cluster-scoped | Namespace-scoped |
| **Availability** | Any `InferenceService` in the cluster | Only `InferenceService` resources in the same namespace |
| **Spec fields** | `sourceModelUri`, `modelSize`, `nodeGroups`, `serviceAccountName`, `storage`, `imagePullSecrets` | `sourceModelUri`, `modelSize`, exactly one of `nodeGroups` or `pvcRef`, `serviceAccountName`, `storage`, `imagePullSecrets` |
| **Resolution priority** | Checked after namespace cache | Checked first for matching `InferenceService` |

:::info[Resolution order]
When an `InferenceService` requests a model, KServe checks for a matching `LocalModelNamespaceCache` in the same namespace first. If no match is found, it falls back to looking for a matching cluster-scoped `LocalModelCache`.
:::

### Create a `LocalModelNamespaceCache`

For node-local caching, use `nodeGroups` as with `LocalModelCache`. The resource is created in the target namespace:

```yaml title="local-model-namespace-cache.yaml"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelNamespaceCache
metadata:
  name: meta-llama3-8b-instruct
  namespace: my-team
spec:
  sourceModelUri: "hf://meta-llama/meta-llama-3-8b-instruct"
  modelSize: 10Gi
  nodeGroups:
    - workers
  serviceAccountName: hf-downloader
```

### Shared PVC import

Starting with KServe v0.22, `LocalModelNamespaceCache` can import a model once onto a pre-created ReadWriteMany (RWX) PVC. Serving replicas then mount the same copy read-only, without per-node fan-out. This mode is unavailable on the cluster-scoped `LocalModelCache`.

Set exactly one of `spec.nodeGroups` and `spec.pvcRef`. The referenced PVC must already exist in the cache's namespace, use `Filesystem` volume mode, include `ReadWriteMany`, and request at least `spec.modelSize` of storage. `pvcRef` is immutable. KServe does not modify or delete the user-owned PVC or its model data when the cache is deleted.

Replace `nfs-csi` with an RWX-capable StorageClass available in your cluster:

```yaml title="shared-pvc-cache.yaml"
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: shared-models
  namespace: my-team
spec:
  accessModes: [ReadWriteMany]
  volumeMode: Filesystem
  storageClassName: nfs-csi
  resources:
    requests:
      storage: 2Gi
---
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelNamespaceCache
metadata:
  name: opt-125m
  namespace: my-team
spec:
  sourceModelUri: hf://facebook/opt-125m
  modelSize: 1Gi
  pvcRef: shared-models
```

Apply the PVC and cache. Wait for `kubectl get localmodelnamespacecache opt-125m -n my-team -o yaml` to report `status.conditions` with `type: Ready`, `status: "True"`, and `reason: ImportSucceeded`. Then create the `InferenceService` with the matching `storageUri`:

```yaml title="inferenceservice-shared-pvc.yaml"
apiVersion: serving.kserve.io/v1beta1
kind: InferenceService
metadata:
  name: opt-125m
  namespace: my-team
spec:
  predictor:
    model:
      modelFormat:
        name: huggingface
      storageUri: hf://facebook/opt-125m
```

The import Job is named `<cache>-import` (long names are hashed) in the cache's namespace. Only one Job runs at a time. Failed Jobs are retained; delete a failed Job to retry. Recreating the PVC with the same name but a new UID triggers a fresh import. If a completed Job is deleted while consumers still use the cache or Pods still mount the PVC, `Ready` becomes `False` with reason `ReimportBlocked` until those consumers and Pods are gone.

The `Ready` condition can also report `PVCNotFound`, `PVCTerminating`, `UnsupportedVolumeMode`, `UnsupportedAccessMode`, `InsufficientCapacity`, `DestinationConflict`, `ImportPending`, `ImportRunning`, `ImportFailed`, `ImportCredentialError`, or `ImportJobConflict`. After success, `status.sharedPVCImport` records the PVC UID and completion time; `status.copies.total` is `1`, and `status.nodeStatus` is empty.

For a shared-PVC import, resolve `serviceAccountName`, `storage`, and `imagePullSecrets` in the cache's namespace, not `localModel.jobNamespace`. The import Job's `fsGroup` comes from `localModel.sharedPVCImportFSGroup` in `inferenceservice-config` (default `1000`), independently of the node-local `localModel.fsGroup`. If namespace admission assigns the group, such as an OpenShift SCC, unset this key; with Helm use `--set kserve.localmodel.sharedPVCImportFSGroup=null`. Changes to this setting affect newly created Jobs only.

### Check the `LocalModelNamespaceCache` Status

For node-local caches, status reporting works the same as `LocalModelCache`:

```bash
kubectl get localmodelnamespacecache meta-llama3-8b-instruct -n my-team -oyaml
```

```yaml title="LocalModelNamespaceCache Status"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelNamespaceCache
metadata:
  name: meta-llama3-8b-instruct
  namespace: my-team
spec:
  sourceModelUri: "hf://meta-llama/meta-llama-3-8b-instruct"
  modelSize: 10Gi
  nodeGroups:
    - workers
  serviceAccountName: hf-downloader
status:
  copies:
    available: 1
    total: 1
  nodeStatus:
    kind-worker: NodeDownloaded
```

On the `LocalModelNode`, namespace-scoped models use a `namespace/modelName` key format in the status to avoid collisions with cluster-scoped models of the same name:

```yaml title="LocalModelNode Status with namespace-scoped models"
apiVersion: serving.kserve.io/v1alpha1
kind: LocalModelNode
metadata:
  name: kind-worker
spec:
  localModels:
    - modelName: meta-llama3-8b-instruct
      sourceModelUri: hf://meta-llama/meta-llama-3-8b-instruct
      namespace: my-team
status:
  modelStatus:
    my-team/meta-llama3-8b-instruct: ModelDownloaded
```

### Deploy InferenceService with `LocalModelNamespaceCache`

The `InferenceService` must be deployed in the same namespace as the `LocalModelNamespaceCache`. The `storageUri` must match the `sourceModelUri` of the cache resource:

```yaml title="inferenceservice.yaml"
apiVersion: serving.kserve.io/v1beta1
kind: InferenceService
metadata:
  name: huggingface-llama3
  namespace: my-team
spec:
  predictor:
    model:
      modelFormat:
        name: huggingface
      args:
        - --model_name=llama3
      storageUri: hf://meta-llama/meta-llama-3-8b-instruct
      resources:
        limits:
          cpu: "6"
          memory: 24Gi
          nvidia.com/gpu: "1"
        requests:
          cpu: "6"
          memory: 24Gi
          nvidia.com/gpu: "1"
```

### Storage Deduplication

The node agent uses a hash of the `sourceModelUri` to determine the physical storage folder on the node. If multiple cache resources (cluster-scoped or namespace-scoped) point to the same `sourceModelUri`, they share the same physical folder on disk. This avoids redundant downloads while correctly tracking status for each cache resource independently.

## Troubleshooting
If you encounter issues with the model cache or download jobs, check the following:
- **Init:OOMKilled**: This indicates that the storage initializer exceeded the memory limits. You can try increasing the memory limits in the `ClusterStorageContainer`.
- Ensure the `LocalModelNodeGroup` is correctly configured and nodes are labeled as expected.
- Verify the `LocalModelCache` status to see if the model was downloaded successfully.
- Check the logs of the download job for any errors:
```bash
kubectl logs job/<job-name> -n kserve-localmodel-jobs
```
- Ensure PVCs are bound correctly and have sufficient storage capacity.
- **Duplicate download jobs**: If the download job completes but a new one keeps getting created, the `local.path` in your `LocalModelNodeGroup` likely does not match the DaemonSet's `hostPath`. The agent checks for models at its own `hostPath` mount and will keep scheduling new jobs if it cannot find the downloaded files. See the [warning above](#create-the-localmodelnodegroup) for how to verify and align these paths.
- **Permission denied errors**: If download jobs or the storage-initializer fail with permission errors (e.g., `mkdir: permission denied` or `group is not 1000`), your host directory likely has incorrect ownership. Kubernetes `hostPath` volumes do not respect `fsGroup` settings. Ensure the target directory on the host is owned by UID/GID 1000:
  ```bash
  sudo chown -R 1000:1000 /mnt/models
  ```
- **DaemonSet not running on expected nodes**: With the default Helm or Kustomize scheduling settings, the DaemonSet requires nodes to be labeled with `kserve/localmodel=worker`. For Helm installs, the scheduling can be changed via the `kserve.localmodelnode.controller.nodeSelector`, `kserve.localmodelnode.controller.affinity`, and `kserve.localmodelnode.controller.tolerations` values.

## Summary

In this guide, you've learned how to:

1. Enable the Local Model Cache feature in KServe
2. Configure credentials for model downloads using inline credentials or `ClusterStorageContainer`
3. Create a `LocalModelNodeGroup` to specify which nodes will store models
4. Create a `LocalModelCache` to specify which models to download and cache locally
5. Specify credentials directly on the cache resource via `serviceAccountName` or `storage` fields
6. Check the status of cached models
7. Deploy an `InferenceService` that uses the locally cached model
8. Use `LocalModelNamespaceCache` for namespace-scoped model caching with multi-tenancy isolation
9. Import once to a shared RWX PVC with `LocalModelNamespaceCache.spec.pvcRef`

Both storage modes let `InferenceService` use a model imported before serving starts. Choose node-local copies for local disk access or a shared PVC for one copy across replicas.
