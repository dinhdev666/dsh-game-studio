/** Canonical plugin and workspace identity shared by runtime modules. */
export declare const STUDIO_ID = "dsh-game-studio";
export declare const STUDIO_MARKER = ".dsh/game-studio.json";
export declare const STUDIO_RULES_RELATIVE = ".dsh/rules";
export declare const STUDIO_LAUNCHER = ".dsh/scripts/game-studio.mjs";
/** Absolute installed package root, resolved from a compiled module URL. */
export declare function packageRootFrom(moduleUrl: string): string;
export declare function studioDirFrom(packageRoot: string): string;
export declare function skillsDirFrom(packageRoot: string): string;
export declare function toPosixPath(path: string): string;
/** Raw version string from the installed package manifest, when readable. */
export declare function packageVersionFrom(packageRoot: string): string | undefined;
