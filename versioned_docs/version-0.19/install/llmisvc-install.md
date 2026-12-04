# LLMInferenceService Installation

This guide covers installation of the LLMInferenceService controller for generative AI model serving.

## Prerequisites

Before installing LLMInferenceService, ensure dependencies are installed:

- **LLMIsvc Dependencies**: See [LLMIsvc Mode Dependencies](./dependencies.md#llmisvc-dependencies)

Required infrastructure:
- cert-manager
- Gateway API CRDs and Extension CRDs
- Envoy Gateway
- Envoy AI Gateway
- Gateway API resources (GatewayClass, Gateway)
- LWS Operator (LeaderWorkerSet)
- External Load Balancer (for local clusters)

## Overview

LLMInferenceService provides optimized serving for generative AI models with features

## Installation Methods

### Method 1: Kustomize

:::info Clone Repository First
If you haven't cloned the KServe repository yet, see [Cloning the Repository](./dependencies#clone-repository).
:::

```bash
# Install LLMInferenceService standalone
kubectl apply -k config/overlays/standalone/llmisvc
```

For addon installation (when KServe is already installed):

```bash
# Install only LLMInferenceService component (no base resources, reuses existing namespace)
kubectl apply -k config/overlays/addons/llmisvc
```

For LLMInferenceServiceConfigs installation
```bash
kubectl apply -k config/llmisvcconfig
```

### Method 2: Helm

#### Install CRDs

```bash
# Using OCI registry (recommended)
helm install kserve-llmisvc-crd oci://ghcr.io/kserve/charts/kserve-llmisvc-crd \
  --version v0.19.0 \
  --namespace kserve \
  --create-namespace

# Or using local charts
helm install kserve-llmisvc-crd ./charts/kserve-llmisvc-crd \
  --namespace kserve \
  --create-namespace
```

#### Install LLMInferenceService Resources

```bash
# Using OCI registry (recommended)
helm install kserve-llmisvc-resources oci://ghcr.io/kserve/charts/kserve-llmisvc-resources \
  --version v0.19.0 \
  --create-namespace \
  --namespace kserve \
  --wait

# Or using local charts
helm install kserve-llmisvc-resources ./charts/kserve-llmisvc-resources \
  --create-namespace \
  --namespace kserve \
  --wait
```

**Addon Installation (when KServe is already installed)**:

```bash
helm install kserve-llmisvc-resources oci://ghcr.io/kserve/charts/kserve-llmisvc-resources \
  --version v0.19.0 \
  --create-namespace \
  --namespace kserve \
  --set kserve.createSharedResources=false
```

#### Install LLMInferenceServiceConfigs

Install pre-configured templates for common LLM frameworks:

```bash
helm upgrade --install kserve-runtime-configs oci://ghcr.io/kserve/charts/kserve-runtime-configs \
  --version v0.19.0 \
  --namespace kserve \
  --reuse-values \
  --set kserve.llmisvcConfigs.enabled=true
```

`kserve-runtime-configs` is shared with KServe's serving runtimes. Using
`--reuse-values` preserves any existing serving runtimes and custom release
values when adding LLMInferenceService after KServe.

### Method 3: Installation Scripts

#### Quick Install (All-in-One)

```bash
cd kserve

# Install dependencies + LLMInferenceService
./hack/setup/quick-install/llmisvc-full-install-helm.sh

# Or use with-manifest version (no clone needed, includes embedded manifests)
./hack/setup/quick-install/llmisvc-full-install-helm-with-manifest.sh
```

## Configuration Options

For detailed configuration options including gateway settings, resource limits, config templates, and multi-node configurations, see the [kserve-llmisvc-resources Helm Chart README](https://github.com/kserve/kserve/blob/release-0.17/charts/kserve-llmisvc-resources/README.md).

### Test Installation

To test your LLMInferenceService installation with a sample, see the [Getting Started with LLMInferenceService](../getting-started/genai-first-llmisvc).

## Uninstallation

### Helm

#### Remove the add-on

Use this procedure if you installed LLMInferenceService as an add-on to KServe
with `kserve.createSharedResources=false`. Keep the `kserve` namespace and the
shared `kserve-runtime-configs` release.

Check the installed release names and chart version with `helm list -n kserve`.
Use `helm get manifest <release> -n kserve` to confirm that neither of the
add-on's releases owns resources that KServe still needs, such as
the `inferenceservice-config` ConfigMap, `selfsigned-issuer` Issuer, `default`
ClusterStorageContainer, or `clusterstoragecontainers.serving.kserve.io` CRD.
If either release owns shared resources, keep it installed until you transfer
their ownership to a release you will keep.

Delete the add-on's custom resources before removing its configuration and CRDs.
CRD deletion also removes any remaining instances of that API across the cluster.

If the shared chart manages LLMInferenceServiceConfigs, use the following command to
disable that group. Use the installed version of the shared chart if it
differs from `v0.19.0`.

```bash
helm upgrade kserve-runtime-configs oci://ghcr.io/kserve/charts/kserve-runtime-configs \
  --version v0.19.0 \
  --namespace kserve \
  --reuse-values \
  --set kserve.llmisvcConfigs.enabled=false
```

Once the upgrade succeeds, remove the add-on releases. If there are no
LLMInferenceServiceConfigs to disable, you can go directly to this step.

```bash
helm uninstall kserve-llmisvc-resources -n kserve
helm uninstall kserve-llmisvc-crd -n kserve
```

#### Remove a standalone installation

Use this procedure when no other components depend on the shared chart or
namespace.

```bash
helm uninstall kserve-runtime-configs -n kserve
helm uninstall kserve-llmisvc-resources -n kserve
helm uninstall kserve-llmisvc-crd -n kserve
kubectl delete namespace kserve
```

### Kustomize

For an add-on, render the overlay from the KServe version you installed.

```bash
kubectl kustomize config/overlays/addons/llmisvc
```

The LLMInferenceService add-on can include
Gateway Inference Extension and llm-d CRDs. Keep any resources that other components still use,
including shared CRDs and the namespace. Save only objects exclusive to the
add-on in a separate manifest and delete those with `kubectl delete -f`.

For a standalone installation, delete the standalone overlay after confirming
no other components use its shared resources or namespace.

```bash
kubectl delete -k config/overlays/standalone/llmisvc
```

### Scripts

Use these scripts only to remove a standalone installation with dedicated
dependencies. The individual uninstall script also removes the shared
`kserve-runtime-configs` release. In a shared installation, use the add-on
procedure for Helm or Kustomize above.

```bash
# Uninstall everything(dependencies + LLMIsvc) using helm quick install script from repo
./hack/setup/quick-install/llmisvc-full-install-helm.sh --uninstall

# Uninstall everything(dependencies + LLMIsvc) using kustomize quick install script
curl -fsSL https://github.com/kserve/kserve/releases/download/v0.19.0/llmisvc-full-install-with-manifests.sh | bash -s -- --uninstall

# Uninstall LLMIsvc by individual script
UNINSTALL=true ENABLE_LLMISVC=true ENABLE_KSERVE=false ./hack/setup/infra/manage.kserve-helm.sh
```

## Next Steps

- [Install LocalModel Controller](./localmodel-install) - For model caching
- [Deploy Your First LLM with LLMInferenceService](../getting-started/genai-first-llmisvc) - Serve an LLM using the advanced LLMInferenceService resource
- [LLMInferenceService Configuration Guide](../model-serving/generative-inference/llmisvc/llmisvc-configuration) - Advanced configuration
