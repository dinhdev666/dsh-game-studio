/**
 * Native DSH skill provider for the packaged DSH Game Studio catalog.
 */
import type { Logger, SkillProvider } from '../dsh.js';
export declare const STUDIO_PROVIDER_NAME = "dsh-game-studio";
/**
 * Packaged skills sit below a user's project and user skills and alongside
 * other bundled catalogs, so they never shadow a project's own instructions.
 */
export declare const STUDIO_SKILL_RANK = 550;
export interface StudioSkillProviderOptions {
    /** Absolute path to the packaged `studio/skills` directory. */
    readonly skillsDir: string;
    /** Absolute path to this plugin's installed package root. */
    readonly packageRoot: string;
    readonly logger?: Logger;
    readonly providerName?: string;
    readonly rank?: number;
}
/**
 * Build a compact, platform-aware runtime note for skills served directly from
 * the installed package. Once a workspace is initialized its own project skill
 * takes precedence and DSH supplies that project skill's directory instead.
 */
export declare function runtimePreamble(packageRoot: string, skillName: string): string;
/** Create a provider over the package's generated studio skill tree. */
export declare function createStudioSkillProvider(options: StudioSkillProviderOptions): SkillProvider;
