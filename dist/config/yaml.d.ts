/**
 * Small dependency-free YAML subset reader for studio configuration.
 *
 * Supports nested mappings, block sequences, inline sequences, quoted and
 * plain scalars, comments and repeated mapping blocks. It is deliberately not
 * a general YAML implementation; scalar configuration values stay strings so
 * callers can apply the studio's own enum rules.
 */
export type YamlValue = string | YamlValue[] | {
    [key: string]: YamlValue;
};
export type YamlMap = {
    [key: string]: YamlValue;
};
export interface ParsedYaml {
    readonly exists: boolean;
    readonly empty: boolean;
    readonly data: YamlMap;
    readonly notes: string[];
    readonly text?: string;
}
export declare function parseScalar(raw: string): YamlValue;
/** Parse a YAML subset from text. */
export declare function parseYaml(text: string): {
    data: YamlMap;
    notes: string[];
};
/** Read a YAML subset from a file without throwing. */
export declare function readYaml(file: string): ParsedYaml;
export declare function lookup(data: YamlMap, dottedPath: string): YamlValue | undefined;
/** Return a scalar config value, treating empty, null, lists and maps as unset. */
export declare function scalarAt(data: YamlMap, dottedPath: string): string | undefined;
export declare function arrayAt(data: YamlMap, dottedPath: string): string[] | undefined;
export declare function childKeysAt(data: YamlMap, dottedPath: string): string[];
