import type { SidebarsConfig } from '@docusaurus/plugin-content-docs';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

/**
 * Creating a sidebar enables you to:
 - create an ordered group of docs
 - render a sidebar for each doc of that group
 - provide next/previous navigation

 The sidebars can be generated from the filesystem, or explicitly defined here.

 Create as many sidebars as you want.
 */
const sidebars: SidebarsConfig = {


  // KServe documentation sidebar
  docsSidebar: [
    'intro',
    {
      type: 'category',
      label: 'Installation',
      link: {
        type: 'generated-index',
      },
      items: [
        { type: 'doc', id: 'install/overview', label: 'Overview' },
        { type: 'doc', id: 'install/dependencies', label: 'Prerequisites' },
        { type: 'doc', id: 'install/kserve-install', label: 'Install KServe' },
        { type: 'doc', id: 'install/llmisvc-install', label: 'Install LLMInferenceService' },
        { type: 'doc', id: 'install/localmodel-install', label: 'Install Local Model Cache' },
        { type: 'doc', id: 'install/upgrade-guide', label: 'Upgrade Guide' },
      ],
    },
    {
      type: 'category',
      label: 'Getting Started',
      link: {
        type: 'generated-index',
        slug: 'getting-started',
      },
      items: [
        'getting-started/quickstart-guide',
        {
          type: 'category',
          label: 'Deploy Your First',
          link: {
            type: 'doc',
            id: 'getting-started/deploy-your-first',
          },
          items: [
            { type: 'doc', id: 'getting-started/genai-first-isvc', label: 'LLM with InferenceService (Standard)' },
            { type: 'doc', id: 'getting-started/genai-first-llmisvc', label: 'LLM with LLMInferenceService (Advanced)' },
            { type: 'doc', id: 'getting-started/predictive-first-isvc', label: 'Predictive InferenceService' },
          ],
        },
        'getting-started/swagger-ui'
      ],
    },
    {
      type: 'category',
      label: 'Concepts',
      link: {
        type: 'doc',
        id: 'concepts/index',
      }, items: [
        {
          type: 'category',
          label: 'Architecture',
          link: {
            type: 'doc',
            id: 'concepts/architecture/index',
          },
          items: [
            {
              type: 'category',
              label: 'Control Plane',
              link: { type: 'doc', id: 'concepts/architecture/control-plane' },
              items: [
                { type: 'doc', id: 'concepts/architecture/control-plane', label: 'InferenceService (Predictive & Standard LLM)' },
                { type: 'doc', id: 'concepts/architecture/control-plane-llmisvc', label: 'LLMInferenceService (Advanced LLM)' },
              ],
            },
            "concepts/architecture/data-plane/data-plane",
            "concepts/architecture/data-plane/v1-protocol",
            {
              type: 'category',
              label: 'Inference Protocol V2',
              link: { type: 'doc', id: 'concepts/architecture/data-plane/v2-protocol/v2-protocol' },
              items: [
                "concepts/architecture/data-plane/v2-protocol/v2-protocol",
                {
                  type: 'category',
                  label: 'Extensions',
                  items: [
                    "concepts/architecture/data-plane/v2-protocol/binary-tensor-data-extension"
                  ],
                }
              ],
            },
          ],
        },
        {
          type: 'category',
          label: 'Resources',
          link: {
            type: 'doc',
            id: 'concepts/resources/index',
          },
          items: [
            "concepts/resources/servingruntime",
            "concepts/resources/inferencegraph",
          ],
        },
      ],
    },
    {
      type: 'category',
      label: 'Model Serving',
      items: [
        "model-serving/observability/distributed-tracing",
        {
          type: 'category',
          label: 'Generative Inference',
          link: { type: 'doc', id: 'model-serving/generative-inference/overview' },
          items: [
            "model-serving/generative-inference/overview",
            {
              type: 'category',
              label: 'LLMInferenceService',
              link: {
                type: 'doc',
                id: 'model-serving/generative-inference/llmisvc/llmisvc-overview',
              },
              items: [
                "model-serving/generative-inference/llmisvc/llmisvc-overview",
                "model-serving/generative-inference/llmisvc/lora-adapters",
                "model-serving/generative-inference/llmisvc/kv-cache-offloading",
                "model-serving/generative-inference/llmisvc/llmisvc-configuration",
                "model-serving/generative-inference/llmisvc/llmisvc-config-composition",
                "model-serving/generative-inference/llmisvc/llmisvc-dependencies",
                {
                  type: 'category',
                  label: 'Integrations',
                  items: [
                    "model-serving/generative-inference/llmisvc/llmisvc-envoy-ai-gateway",
                    "model-serving/generative-inference/llmisvc/llmisvc-agentgateway",
                  ],
                },
                "model-serving/generative-inference/llmisvc/llmisvc-status",
                {
                  type: 'category',
                  label: 'Traffic Management',
                  items: [
                    "model-serving/generative-inference/llmisvc/canary-rollout",
                    "model-serving/generative-inference/llmisvc/canary-rollout-observability",
                  ],
                },
                "model-serving/generative-inference/llmisvc/autoscaling/llmisvc-autoscaling",
                "model-serving/generative-inference/llmisvc/autoscaling/llmisvc-autoscaling-examples",
                "model-serving/generative-inference/llmisvc/tutorials",
              ],
            },
            {
              type: 'category',
              label: 'Tasks',
              items: [
                "model-serving/generative-inference/tasks/text-generation/text-generation",
                "model-serving/generative-inference/tasks/text2text-generation/text2text-generation",
                "model-serving/generative-inference/tasks/embedding/embedding",
                "model-serving/generative-inference/tasks/reranking/rerank",
              ],
            },
            "model-serving/generative-inference/sdk-integration/sdk-integration",
            {
              type: 'category',
              label: 'KV Cache Offloading',
              link: {
                type: 'doc',
                id: 'model-serving/generative-inference/kvcache-offloading/kvcache-offloading',
              },
              items: [
                "model-serving/generative-inference/kvcache-offloading/kvcache-offloading",
                "model-serving/generative-inference/kvcache-offloading/kvcache-offloading-manual",
                "model-serving/generative-inference/kvcache-offloading/kvcache-offloading-operator",
              ],
            },
            "model-serving/generative-inference/modelcache/localmodel",
            {
              type: 'category',
              label: 'Kernel Cache',
              link: {
                type: 'doc',
                id: 'model-serving/generative-inference/modelcache/kernel-cache/overview',
              },
              items: [
                "model-serving/generative-inference/modelcache/kernel-cache/overview",
                "model-serving/generative-inference/modelcache/kernel-cache/getting-started",
                "model-serving/generative-inference/modelcache/kernel-cache/registry-authentication",
                "model-serving/generative-inference/modelcache/kernel-cache/node-groups",
                "model-serving/generative-inference/modelcache/kernel-cache/capture-lifecycle",
                "model-serving/generative-inference/modelcache/kernel-cache/identity-and-selection",
                "model-serving/generative-inference/modelcache/kernel-cache/artifact-security",
                "model-serving/generative-inference/modelcache/kernel-cache/troubleshooting",
              ],
            },
            "model-serving/generative-inference/autoscaling/autoscaling",
            "model-serving/generative-inference/multi-node/multi-node",
            "model-serving/generative-inference/ai-gateway/envoy-ai-gateway",
          ],
        },
        {
          type: 'category',
          label: 'Predictive Inference',
          items: [
            {
              type: 'category',
              label: 'Model Serving Runtimes',
              link: { type: 'doc', id: 'model-serving/predictive-inference/frameworks/overview' },
              items: [
                "model-serving/predictive-inference/frameworks/overview",
                {
                  type: 'category',
                  label: 'Supported Frameworks',
                  items: [
                    "model-serving/predictive-inference/frameworks/tensorflow/tensorflow",
                    "model-serving/predictive-inference/frameworks/triton/torchscript/torchscript",
                    "model-serving/predictive-inference/frameworks/sklearn/sklearn",
                    "model-serving/predictive-inference/frameworks/xgboost/xgboost",
                    "model-serving/predictive-inference/frameworks/autogluon/autogluon",
                    "model-serving/predictive-inference/frameworks/pmml/pmml",
                    "model-serving/predictive-inference/frameworks/spark-mllib/spark-mllib",
                    "model-serving/predictive-inference/frameworks/lightgbm/lightgbm",
                    "model-serving/predictive-inference/frameworks/paddle/paddle",
                    "model-serving/predictive-inference/frameworks/mlflow/mlflow",
                    "model-serving/predictive-inference/frameworks/onnx/onnx",
                    {
                      type: 'category',
                      label: 'Hugging Face',
                      items: [
                        "model-serving/predictive-inference/frameworks/huggingface/overview",
                        "model-serving/predictive-inference/frameworks/huggingface/token-classification/token-classification",
                        "model-serving/predictive-inference/frameworks/huggingface/text-classification/text-classification",
                        "model-serving/predictive-inference/frameworks/huggingface/fill-mask/fill-mask",
                      ]
                    },
                  ]
                },
                {
                  type: 'category',
                  label: 'Multi-Framework Runtimes',
                  items: [
                    {
                      type: 'category',
                      label: 'Triton',
                      items: [
                        "model-serving/predictive-inference/frameworks/triton/torchscript/torchscript",
                        "model-serving/predictive-inference/frameworks/triton/tensorflow/tensorflow",
                        "model-serving/predictive-inference/frameworks/triton/huggingface/huggingface",
                      ]
                    },
                  ]
                },
                {
                  type: 'category',
                  label: 'Custom Predictor',
                  link: {
                    type: 'doc',
                    id: 'model-serving/predictive-inference/frameworks/custom-predictor/custom-predictor',
                  },
                  items: [
                    "model-serving/predictive-inference/frameworks/custom-predictor/custom-predictor",
                    "model-serving/predictive-inference/frameworks/custom-predictor/sync-predict",
                  ],
                },
              ]
            },
            {
              type: 'category',
              label: 'Transformers (Pre/Post Processing)',
              items: [
                "model-serving/predictive-inference/transformers/custom-transformer/custom-transformer",
                "model-serving/predictive-inference/transformers/collocation/collocation",
                "model-serving/predictive-inference/transformers/feast-feature-store/feast-feature-store",
              ]
            },
            {
              type: 'category',
              label: 'Model Explainability',
              items: [
                "model-serving/predictive-inference/explainers/overview",
                "model-serving/predictive-inference/explainers/trustyai/trustyai",
                {
                  type: 'category',
                  label: 'Alibi Explainer',
                  items: [
                    "model-serving/predictive-inference/explainers/alibi/image-explainer/image-explainer",
                    "model-serving/predictive-inference/explainers/alibi/tabular-explainer/tabular-explainer",
                    "model-serving/predictive-inference/explainers/alibi/text-explainer/text-explainer",
                  ]
                },
              ]
            },
            {
              type: 'category',
              label: 'Model Monitoring',
              items: [
                "model-serving/predictive-inference/detect/alibi/alibi-detect",
                "model-serving/predictive-inference/detect/aif/aif",
                "model-serving/predictive-inference/detect/art/art",
              ]
            },
            {
              type: 'category',
              label: 'Payload Logging',
              link: {
                type: 'doc',
                id: 'model-serving/predictive-inference/logger/index',
              },
              items: [
                "model-serving/predictive-inference/logger/basic-logger",
                "model-serving/predictive-inference/logger/request-header-logger",
                "model-serving/predictive-inference/logger/tls-logger",
                "model-serving/predictive-inference/logger/knative-eventing-logger",
                "model-serving/predictive-inference/logger/blob-storage-logger",
              ]
            },
            {
              type: 'category',
              label: 'Request Batcher',
              items: [
                "model-serving/predictive-inference/batcher/batcher",
              ]
            },
            {
              type: 'category',
              label: 'Autoscaling',
              items: [
                "model-serving/predictive-inference/autoscaling/kpa-autoscaler",
                "model-serving/predictive-inference/autoscaling/hpa-autoscaler",
                "model-serving/predictive-inference/autoscaling/keda-autoscaler",
              ]
            },
            {
              type: 'category',
              label: 'Kafka',
              items: [
                "model-serving/predictive-inference/kafka/kafka",
              ]
            },
            {
              type: 'category',
              label: 'Inference Observability',
              items: [
                "model-serving/predictive-inference/observability/prometheus-metrics",
                "model-serving/predictive-inference/observability/grafana-dashboards",
                "model-serving/predictive-inference/observability/distributed-tracing",
              ]
            },
            {
              type: 'category',
              label: 'Rollout Strategies',
              items: [
                "model-serving/predictive-inference/rollout-strategies/canary",
                "model-serving/predictive-inference/rollout-strategies/canary-example",
                "model-serving/predictive-inference/rollout-strategies/rollout-strategy-standard",
              ]
            },
          ]
        },
        {
          type: 'category',
          label: 'InferenceGraph',
          items: [
            'model-serving/inferencegraph/overview',
            'model-serving/inferencegraph/image-pipeline/image-pipeline',
          ],
        },
        {
          type: 'category',
          label: 'Model Storage',
          items: [
            'model-serving/storage/overview',
            'model-serving/storage/multiple-storage-uris',
            'model-serving/storage/storage-containers/storage-containers',
            'model-serving/storage/storage-initializer-volume',
            {
              type: 'category',
              label: 'Supported Providers',
              items: [
                'model-serving/storage/providers/hf',
                'model-serving/storage/providers/ms',
                'model-serving/storage/providers/azure',
                'model-serving/storage/providers/s3/s3',
                'model-serving/storage/providers/gcs',
                'model-serving/storage/providers/git',
                'model-serving/storage/providers/uri',
                'model-serving/storage/providers/pvc',
                'model-serving/storage/providers/oci',
              ],
            },
            'model-serving/storage/certificate/self-signed',
            'model-serving/storage/confidential/confidential-model-serving',
          ],
        },
        {
          type: 'category',
          label: 'Node Scheduling',
          items: [
            'model-serving/node-scheduling/overview',
            'model-serving/node-scheduling/isvc-node-scheduling',
          ],
        },
      ],
    },
    {
      type: 'category',
      label: 'Administrator Guide',
      items: [
        'admin-guide/overview',
        {
          type: 'category',
          label: 'Generative Inference',
          items: [
            {
              type: 'doc',
              id: 'admin-guide/kubernetes-deployment-llmisvc',
              label: 'Kubernetes Deployment Installation Guide (LLMIsvc)',
            }
          ]
        },
        {
          type: 'category',
          label: 'Predictive Inference',
          items: [
            'admin-guide/kubernetes-deployment',
            {
              type: 'category',
              label: 'Knative Deployment',
              items: [
                'admin-guide/serverless/serverless',
                'admin-guide/serverless/kourier-networking/index',
                'admin-guide/serverless/servicemesh/index'
              ]
            }
          ]
        },
        'admin-guide/gatewayapi-migration',
        'admin-guide/configurations',
        'admin-guide/secure-controller-metrics',
      ]
    },
    {
      type: 'category',
      label: 'Developer Guide',
      link: {
        type: 'doc',
        id: 'developer-guide/index',
      },
      items: [
        'developer-guide/index',
        'developer-guide/contribution',
        'developer-guide/debugging',
      ],
    },
    {
      type: 'category',
      label: 'API Reference',
      items: [
        'reference/crd-api',
        'reference/integrations',
        {
          type: 'category',
          label: 'Inference Client SDK',
          items: [
            'reference/inference-client/inference-rest-client',
            'reference/inference-client/inference-grpc-client',
          ],
        },
        'reference/python-runtime-sdk/python-runtime-sdk',
        'reference/time_series/api',
        'reference/controlplane-client/controlplane-client-sdk',
        {
          type: 'category',
          label: 'Open Inference Protocol (OIP)',
          items: [
            {
              type: 'category',
              label: 'REST API',
              items: [
                require('./docs/reference/oip/sidebar.ts'),
              ],
            },
            {
              type: 'category',
              label: 'gRPC API',
              items: [
                {
                  type: 'doc',
                  id: 'reference/oip/grpc-api',
                },
              ],
            },
          ]
        },
      ],
    },
  ],

  // Community sidebar
  // This sidebar is used for community-related documentation and links.
  communitySidebar: [
    {
      type: 'category',
      label: 'Community',
      items: [
        'community/get-involved',
        'community/adopters',
        'community/presentations',
        {
          type: 'link',
          label: 'Blog',
          href: '/blog',
        },
      ],
    },
  ],
};

export default sidebars;
