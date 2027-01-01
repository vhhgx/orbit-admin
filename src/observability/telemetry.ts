import type { Logger } from "pino";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { ParentBasedSampler, TraceIdRatioBasedSampler } from "@opentelemetry/sdk-trace-base";
import type { AppConfig } from "../config/env.js";

export interface TelemetryRuntime {
  enabled: boolean;
  shutdown(): Promise<void>;
}

export async function startTelemetry(config: AppConfig, logger: Logger): Promise<TelemetryRuntime> {
  if (!config.OTEL_ENABLED) return { enabled: false, shutdown: async () => undefined };
  try {
    const exporter = new OTLPTraceExporter({ url: config.OTEL_EXPORTER_OTLP_ENDPOINT, timeoutMillis: config.OTEL_EXPORT_TIMEOUT_MS });
    const sdk = new NodeSDK({
      serviceName: config.OTEL_SERVICE_NAME,
      traceExporter: exporter,
      sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(config.OTEL_SAMPLE_RATIO) }),
      instrumentations: [getNodeAutoInstrumentations()]
    });
    sdk.start();
    logger.info({ endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT, service: config.OTEL_SERVICE_NAME }, "OpenTelemetry initialized");
    return {
      enabled: true,
      shutdown: async () => {
        try { await sdk.shutdown(); } catch (error) { logger.warn({ err: error }, "OpenTelemetry shutdown failed"); }
      }
    };
  } catch (error) {
    logger.warn({ err: error }, "OpenTelemetry initialization failed; continuing without tracing");
    return { enabled: false, shutdown: async () => undefined };
  }
}
