/**
 * Offline validation for the adapted awesome-gamedev-agent-skills trigger
 * evaluation set. This checks coverage and shape without calling a model.
 */
export type TriggerKind = 'should' | 'near-miss' | 'combo' | 'none';
export interface TriggerPrompt {
    readonly id: string;
    readonly prompt: string;
    readonly expected: readonly string[];
    readonly kind: TriggerKind;
    readonly notes: string;
}
export interface TriggerValidationReport {
    readonly ok: boolean;
    readonly file: string;
    readonly total: number;
    readonly skills: number;
    readonly counts: Readonly<Record<TriggerKind, number>>;
    readonly issues: readonly string[];
}
export declare function validateTriggerEvals(root: string, layout?: 'studio' | 'dsh'): TriggerValidationReport;
