---
title: Hugging Face
description: Deploy InferenceService with models from Hugging Face Hub in KServe, including support for both public and private models.
---

# Deploy InferenceService with model from Hugging Face Hub

You can specify the `storageUri` field on `InferenceService` YAML with the following format to deploy the models from Hugging Face Hub.

```
hf://${REPO}/${MODEL}:${HASH}(optional)
```

e.g. ```hf://facebook/opt-125m```

## Public Hugging Face Models

If no credential is provided, anonymous client will be used to download the model from HF repo.

## Private Hugging Face Models

KServe supports authenticating with `HF_TOKEN` for downloading the model and create a Kubernetes secret to store the HF token.

```yaml title="yaml"
apiVersion: v1
kind: Secret
metadata:
  name: storage-config
type: Opaque
data:
  HF_TOKEN: aGZfVk5Vd1JVAUdCa0l4WmZMTHVrc2VHeW9VVm9udU5pBHUVT==
```

## Deploy InferenceService with Models from HF Hub

### Option 1: Use Service Account with Secret Ref
Create a Kubernetes `ServiceAccount` with the HF token secret name reference and specify the `ServiceAccountName` in the `InferenceService` Spec.

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: hfserviceacc
secrets:
  - name: storage-config
---
apiVersion: serving.kserve.io/v1beta1
kind: InferenceService
metadata:
  name: huggingface-llama3
spec:
  predictor:
    serviceAccountName: hfserviceacc  # Option 1 for authenticating with HF_TOKEN
    model:
      modelFormat:
        name: huggingface
      args:
        - --model_name=llama3
        - --model_dir=/mnt/models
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

### Configure the storage initializer with a ClusterStorageContainer

If you need to set `HF_TOKEN` directly on the storage-initializer container, define a
`ClusterStorageContainer` with:

- `workloadType: initContainer`;
- a supported URI format with the `hf://` prefix; and
- a Secret-backed `HF_TOKEN` environment variable.

The `ClusterStorageContainer` is cluster-scoped, but the referenced Secret must be in
the same namespace as the `InferenceService`. See [Providing Credentials with a
ClusterStorageContainer](../storage-containers/storage-containers.md#providing-credentials)
for a complete example.

## Check the InferenceService status.

```bash
kubectl get inferenceservices huggingface-llama3
```

:::tip[Expected Output]

```bash
NAME                 URL                                                   READY   PREV   LATEST   PREVROLLEDOUTREVISION   LATESTREADYREVISION                          AGE
huggingface-llama3   http://huggingface-llama3.default.example.com         True           100                              huggingface-llama3-predictor-default-47q2g   7d23h
```

:::

## Download Only Selected Files

Many Hugging Face repositories ship the same model in several formats, such as
safetensors, ONNX, TensorFlow and Flax. By default, the storage initializer downloads
the whole repository. To limit what it downloads, set these environment variables on
the storage-initializer container:

| Variable | Behavior |
|----------|----------|
| `STORAGE_ALLOW_PATTERNS` | Download only files that match at least one pattern. |
| `STORAGE_IGNORE_PATTERNS` | Skip files that match any pattern. |

Patterns are [fnmatch](https://docs.python.org/3/library/fnmatch.html) globs, matched
against each file's path relative to the repository root. Set the value as a JSON array,
such as `'["*.onnx", "onnx/*"]'`, or as a comma-separated list, such as `*.onnx,onnx/*`.
If you set both variables, a file is downloaded only when it matches an allow pattern
and no ignore pattern. The same variables apply to the other storage providers.

### InferenceService

Create a `ClusterStorageContainer` that sets the variable, and select it from the
`InferenceService` with `storageContainerName`:

```yaml
apiVersion: serving.kserve.io/v1alpha1
kind: ClusterStorageContainer
metadata:
  name: hf-skip-onnx
spec:
  container:
    name: storage-initializer
    image: kserve/storage-initializer:latest
    env:
      - name: STORAGE_IGNORE_PATTERNS
        value: '["*.onnx", "onnx/*", "flax_model*", "tf_model*", "rust_model*"]'
  supportedUriFormats:
    - prefix: hf://nomic-ai/nomic-embed-text-v1.5
  workloadType: initContainer
---
apiVersion: serving.kserve.io/v1beta1
kind: InferenceService
metadata:
  name: nomic-embed
spec:
  predictor:
    storageContainerName: hf-skip-onnx
    model:
      modelFormat:
        name: huggingface
      storageUri: hf://nomic-ai/nomic-embed-text-v1.5
```

:::note

Scope `supportedUriFormats` to the model URI, not to all of `hf://`. When two
`ClusterStorageContainer` resources match the same URI, KServe doesn't guarantee which one
it uses, so a broad `hf://` matcher could apply these patterns to other `InferenceService`
resources. `storageContainerName` makes this one the choice for the example workload; the
selected `ClusterStorageContainer` must still support the URI. Don't edit the `default`
`ClusterStorageContainer`: it handles every other storage URI format.

:::

### LLMInferenceService

Add an init container named `storage-initializer` to `spec.template`. The controller
merges its `env` into the storage-initializer container that it generates:

```yaml
apiVersion: serving.kserve.io/v1alpha2
kind: LLMInferenceService
metadata:
  name: nomic-embed
spec:
  model:
    uri: hf://nomic-ai/nomic-embed-text-v1.5
  template:
    initContainers:
      - name: storage-initializer
        env:
          - name: STORAGE_IGNORE_PATTERNS
            value: '["*.onnx", "onnx/*", "flax_model*", "tf_model*", "rust_model*"]'
```
