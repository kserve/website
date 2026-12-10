# KServe Installation

This guide covers installation of the KServe controller for predictive AI model serving.

## Prerequisites

Before installing KServe, ensure dependencies are installed based on your deployment mode:

- **Knative Mode**: See [Knative Mode Dependencies](./dependencies.md#knative-mode-dependencies)
- **Standard Mode**: See [Standard Mode Dependencies](./dependencies.md#standard-mode-dependencies)

## Deployment Modes

KServe supports two deployment modes:

| Mode | Description |
|------|-------------|
| **Knative** | Serverless deployment with Knative|
| **Standard** | Raw Kubernetes deployments using base Kubernetes features|

## Installation Methods

### Method 1: Kustomize

#### Knative Mode

:::info Clone Repository First
If you haven't cloned the KServe repository yet, see [Cloning the Repository](./dependencies#clone-repository).
:::

```bash
# Install KServe with all components
kubectl apply -k config/overlays/standalone/kserve
```

For addon installation (when LLMIsvc is already installed):

```bash
# Install only KServe component (no base resources, reuses existing namespace)
kubectl apply -k config/overlays/addons/kserve
```

#### Standard Mode

```bash
# Set deployment mode to Standard
# Edit the inferenceservice ConfigMap
vi config/configmap/inferenceservice.yaml

# Change the deploy section to:
# deploy: |
#   {
#     "defaultDeploymentMode": "Standard"
#   }

# Apply
kubectl apply -k config/overlays/standalone/kserve
```

#### Install ClusterServingRuntimes

```bash
# Install all runtimes
kubectl apply -k config/runtimes
```

### Method 2: Helm

#### Install CRDs

First, install the KServe CRDs:

```bash
# Using OCI registry (recommended)
helm install kserve-crd oci://ghcr.io/kserve/charts/kserve-crd \
  --version v0.21.0 \
  --namespace kserve \
  --create-namespace

# Or using local charts
helm install kserve-crd ./charts/kserve-crd \
  --namespace kserve \
  --create-namespace
```

#### Install KServe Resources

**Knative Mode**:

```bash
helm install kserve-resources oci://ghcr.io/kserve/charts/kserve-resources \
  --version v0.21.0 \
  --namespace kserve \
  --set kserve.controller.deploymentMode=Knative \
  --wait
```

**Standard Mode**:

```bash
helm install kserve-resources oci://ghcr.io/kserve/charts/kserve-resources \
  --version v0.21.0 \
  --namespace kserve \
  --set kserve.controller.deploymentMode=Standard \
  --wait
```

**Addon Installation (when LLMIsvc is already installed)**:

```bash
helm install kserve-resources oci://ghcr.io/kserve/charts/kserve-resources \
  --version v0.21.0 \
  --namespace kserve \
  --set kserve.createSharedResources=false \
  --wait
```

#### Install ClusterServingRuntimes

The `kserve-resources` chart installs the controller but does not install the
default `ClusterServingRuntime` resources. Install them separately before
deploying an `InferenceService` that uses a supported model format:

```bash
helm upgrade --install kserve-runtime-configs oci://ghcr.io/kserve/charts/kserve-runtime-configs \
  --version v0.21.0 \
  --namespace kserve \
  --reuse-values \
  --set kserve.servingruntime.enabled=true \
  --wait
```

Use the same chart version as the KServe components installed above.
`--reuse-values` preserves the existing release's configuration when adding
KServe to an existing LLMInferenceService installation, including
`kserve.llmisvcConfigs.enabled=true`. On a fresh installation, LLMInferenceService
configs remain disabled.

### Method 3: Installation Scripts

#### Quick Install (All-in-One)

**Knative Mode**:

```bash
cd kserve

# Install dependencies + KServe
./hack/setup/quick-install/kserve-knative-mode-full-install-helm.sh

# Or use with-manifest version (no clone needed, includes embedded manifests)
curl -fsSL https://github.com/kserve/kserve/releases/download/v0.21.0/kserve-knative-mode-full-install-with-manifests.sh
| bash
```

**Standard Mode**:

```bash
cd kserve

# Install dependencies + KServe
./hack/setup/quick-install/kserve-standard-mode-full-install-helm.sh

# Or use with-manifest version (no clone needed, includes embedded manifests)
curl -fsSL https://github.com/kserve/kserve/releases/download/v0.21.0/kserve-standard-mode-full-install-with-manifests.sh
| bash
```

## Configuration Helm Options

For detailed configuration options including deployment mode, gateway settings, resource limits, and runtime configurations, see the [kserve-resources Helm Chart README](https://github.com/kserve/kserve/blob/release-0.17/charts/kserve-resources/README.md).


## Uninstallation

### Helm

#### Remove the add-on

Use this procedure if you installed KServe as an add-on to LLMInferenceService
with `kserve.createSharedResources=false`. Keep the `kserve` namespace and the
shared `kserve-runtime-configs` release.

Check the installed release names and chart version with `helm list -n kserve`.
Use `helm get manifest <release> -n kserve` to confirm that neither of the
add-on's releases owns resources that LLMInferenceService still needs, such as
the `inferenceservice-config` ConfigMap, `selfsigned-issuer` Issuer, `default`
ClusterStorageContainer, or `clusterstoragecontainers.serving.kserve.io` CRD.
If either release owns shared resources, keep it installed until you transfer
their ownership to a release you will keep.

Delete the add-on's custom resources before removing its configuration and CRDs.
CRD deletion also removes any remaining instances of that API across the cluster.

If the shared chart manages ClusterServingRuntimes, use the following command to
disable that group. Use the installed version of the shared chart if it
differs from `v0.21.0`.

```bash
helm upgrade kserve-runtime-configs oci://ghcr.io/kserve/charts/kserve-runtime-configs \
  --version v0.21.0 \
  --namespace kserve \
  --reuse-values \
  --set kserve.servingruntime.enabled=false
```

Once the upgrade succeeds, remove the add-on releases. If there are no
ClusterServingRuntimes to disable, you can go directly to this step.

```bash
helm uninstall kserve-resources -n kserve
helm uninstall kserve-crd -n kserve
```

#### Remove a standalone installation

Use this procedure when no other components depend on the shared chart or
namespace.

```bash
helm uninstall kserve-runtime-configs -n kserve
helm uninstall kserve-resources -n kserve
helm uninstall kserve-crd -n kserve
kubectl delete namespace kserve
```

### Kustomize

For an add-on, render the overlay from the KServe version you installed.

```bash
kubectl kustomize config/overlays/addons/kserve
```

The KServe add-on includes the shared
`clusterstoragecontainers.serving.kserve.io` CRD. Keep any resources that other components still use,
including shared CRDs and the namespace. Save only objects exclusive to the
add-on in a separate manifest and delete those with `kubectl delete -f`.

For a standalone installation, delete the standalone overlay after confirming
no other components use its shared resources or namespace.

```bash
kubectl delete -k config/overlays/standalone/kserve
```

### Scripts

Use these scripts only to remove a standalone installation with dedicated
dependencies. The individual uninstall script also removes the shared
`kserve-runtime-configs` release. In a shared installation, use the add-on
procedure for Helm or Kustomize above.

```bash
# Uninstall everything(dependencies + KServe) using helm quick install script from repo
./hack/setup/quick-install/kserve-knative-mode-full-install-helm.sh --uninstall

# Uninstall everything(dependencies + KServe) using kustomize quick install script
curl -fsSL https://github.com/kserve/kserve/releases/download/v0.21.0/kserve-knative-mode-full-install-with-manifests.sh
| bash -s -- --uninstall

# Uninstall KServe by individual script
UNINSTALL=true ./hack/setup/infra/manage.kserve-helm.sh
```

## Next Steps

- [Install LLMIsvc Controller](./llmisvc-install) - For generative AI workloads
- [Install LocalModel Controller](./localmodel-install) - For model caching
- [Getting Started Guide](../getting-started/quickstart-guide) - Deploy your first model
