/**
 * Engine-aware folder, command and platform resolution.
 *
 * The table under `studio/engines/engines.tsv` is the single source of truth
 * for engine folders and default commands. An explicit `engine.code_root` or
 * `engine.test_root` override is validated against the real directory tree and
 * never silently falls back to the engine default when it is unusable.
 */
import { type YamlMap } from './yaml.js';
import type { StudioProjectConfig } from './studio-config.js';
export interface EngineRow {
    readonly engine: string;
    readonly code_root: string;
    readonly test_root: string;
    readonly asset_root: string;
    readonly run: string;
    readonly build: string;
    readonly test: string;
    readonly smoke: string;
}
export interface RootResolution {
    readonly status: 'ok' | 'invalid' | 'unset';
    readonly root?: string;
    readonly source?: string;
    readonly reason?: string;
}
export interface EngineNameResolution {
    readonly name?: string;
    readonly source?: string;
}
export interface TechnicalPreferences {
    readonly fields: Readonly<Record<string, string>>;
    readonly source: string;
    readonly fieldSources: Readonly<Record<string, string>>;
}
export declare const ENGINE_TABLE_RELATIVE = ".dsh/engines/engines.tsv";
/** Built-in fallback mirrors the packaged engine table for hosts without a workspace copy. */
export declare const DEFAULT_ENGINE_ROWS: readonly EngineRow[];
/** Read a tab-separated engine table. Missing or malformed tables return the built-in rows. */
export declare function readEngineTable(path?: string): readonly EngineRow[];
/** Locate the packaged engine table in the repository or inside `.dsh/runtime/`. */
export declare function loadEngineRows(): readonly EngineRow[];
/** Normalize the strings YAML callers use for null to an unset value. */
export declare function normalizeNull(value: string | undefined): string | undefined;
/** Read a scalar, treating quoted and unquoted YAML null spellings as unset. */
export declare function normalizedScalarAt(data: YamlMap, dottedPath: string): string | undefined;
/** A list of usable string entries, dropping empty and null placeholders. */
export declare function stringListAt(data: YamlMap, dottedPath: string): string[] | undefined;
export declare function engineRowFor(rows: readonly EngineRow[], name: string | undefined): EngineRow | undefined;
/** Read the legacy technical-preferences fields and report which file supplied each field. */
export declare function readTechnicalPreferences(root: string): TechnicalPreferences;
/** Resolve the configured engine name from project.yaml, then the legacy preferences record. */
export declare function resolveEngineName(config: StudioProjectConfig, preferences?: TechnicalPreferences): EngineNameResolution;
/**
 * Validate an engine.code_root or engine.test_root override.
 * Returns undefined when the value is unset/placeholder, otherwise either
 * `{ root }` for a usable folder or `{ reason }` for an invalid one.
 */
export declare function validateRootOverride(root: string, raw: string | undefined, options?: {
    testRoot?: boolean;
}): {
    root?: string;
    reason?: string;
} | undefined;
/** Resolve the engine-specific game code root. */
export declare function resolveCodeRoot(config: StudioProjectConfig, rows?: readonly EngineRow[], preferences?: TechnicalPreferences): RootResolution;
/** Resolve the engine-specific test root. Unset never guesses a folder. */
export declare function resolveTestRoot(config: StudioProjectConfig, rows?: readonly EngineRow[], preferences?: TechnicalPreferences): RootResolution;
/** Render the CLI line for `config resolve-code-root` and `config resolve-test-root`. */
export declare function formatRootResolution(resolution: RootResolution): string;
/** The `engine_row` derived line. */
export declare function renderEngineRow(config: StudioProjectConfig, rows: readonly EngineRow[], preferences?: TechnicalPreferences): string;
/** The `input_methods` derived line. */
export declare function renderInputMethods(config: StudioProjectConfig, preferences?: TechnicalPreferences): string;
/** Locate the engine table inside a project or plugin root. */
export declare function engineTablePath(root: string, relative?: string): string | undefined;
