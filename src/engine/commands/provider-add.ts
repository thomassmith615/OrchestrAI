/**
 * `orch provider add <name>` selects and configures a provider.
 *
 * It writes only the keys it changes, and never writes a credential. Secrets
 * stay in the environment. `--base-url` points a compatible provider at another
 * endpoint, such as a local runtime, which then needs no credential at all.
 */
import { patchConfigFile } from "../../core/config/index.js";
import { findProvider, providerIds } from "../../providers/index.js";
import { needsCredential } from "../../providers/types.js";
import { EXIT_CODES, OrchestraiError } from "../../core/errors.js";
import { requireConfig, requireWorkspace } from "../command.js";
import type { ConfigPatch } from "../../core/config/index.js";
import type { CommandContext, CommandDefinition, CommandResult } from "../command.js";

export interface ProviderAddData {
  readonly provider: string;
  readonly model: string | null;
  readonly baseUrl: string | null;
  readonly changed: readonly string[];
  readonly credentialEnv: string;
  readonly credentialPresent: boolean;
  readonly configPath: string;
}

export const providerAddCommand: CommandDefinition<ProviderAddData> = {
  name: "provider add",
  summary: "Select and configure an AI provider",
  args: [{ name: "name", description: "Provider id, e.g. anthropic" }],
  options: [
    { flags: "--model <id>", description: "Pin a model for this provider" },
    {
      flags: "--base-url <url>",
      description: "Endpoint for a compatible provider, e.g. http://localhost:11434/v1",
    },
  ],
  requires: { repository: true, config: true },

  execute(context: CommandContext): Promise<CommandResult<ProviderAddData>> {
    const workspace = requireWorkspace(context);
    const name = context.args[0] ?? "";
    const descriptor = findProvider(name);

    if (descriptor === undefined) {
      // Rejecting rather than throwing keeps the promise contract intact for
      // callers that never enter an async frame.
      return Promise.reject(
        new OrchestraiError(`Unknown provider: ${name}`, {
          code: "provider.unknown",
          exitCode: EXIT_CODES.configuration,
          hint: `Known providers: ${providerIds().join(", ")}`,
        }),
      );
    }

    const modelOption = context.options["model"];
    const model = typeof modelOption === "string" ? modelOption : null;

    const baseUrlOption = context.options["baseUrl"];
    const baseUrlGiven = typeof baseUrlOption === "string" ? baseUrlOption : null;
    if (baseUrlGiven !== null && !/^https?:\/\//.test(baseUrlGiven)) {
      return Promise.reject(
        new OrchestraiError(`Not an http(s) URL: ${baseUrlGiven}`, {
          code: "provider.base_url",
          exitCode: EXIT_CODES.configuration,
          hint: "For example http://localhost:11434/v1",
        }),
      );
    }

    const patch: ConfigPatch = {
      provider: descriptor.id,
      ...(model === null ? {} : { model }),
      ...(baseUrlGiven === null ? {} : { baseUrl: baseUrlGiven }),
    };

    const changed = patchConfigFile(workspace.configPath, context.hosts.fs, patch);

    const credential = context.hosts.env[descriptor.credentialEnv];
    const credentialPresent = credential !== undefined && credential !== "";
    // The endpoint in force after this change: the one given, or the one configured.
    const baseUrl = baseUrlGiven ?? requireConfig(context).values.baseUrl;
    const credentialRequired = needsCredential(descriptor, baseUrl);

    const notes =
      credentialPresent || !credentialRequired
        ? []
        : [`${descriptor.credentialEnv} must be set in the environment before use.`];

    return Promise.resolve({
      data: {
        provider: descriptor.id,
        model,
        baseUrl,
        changed,
        credentialEnv: descriptor.credentialEnv,
        credentialPresent,
        configPath: workspace.configPath,
      },
      report: {
        fields: [
          { label: "Provider", value: descriptor.displayName },
          { label: "Model", value: model ?? `${descriptor.defaultModel} (default)` },
          ...(baseUrl === null ? [] : [{ label: "Endpoint", value: baseUrl }]),
          {
            label: "Config",
            value: changed.length === 0 ? "unchanged" : changed.join(", "),
          },
          {
            label: "Credential",
            value: !credentialRequired
              ? baseUrl !== null && descriptor.credentialRequired !== false
                ? "none needed (local endpoint)"
                : "none needed"
              : credentialPresent
                ? `${descriptor.credentialEnv} set`
                : `${descriptor.credentialEnv} not set`,
            status: credentialPresent || !credentialRequired ? "pass" : "warn",
          },
        ],
        notes,
      },
    });
  },
};
