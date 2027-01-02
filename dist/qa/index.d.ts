/** Native DSH Game Studio QA harness public API. */
export { runQaCli, type QaCliOptions } from './cli.js';
export { validateTriggerEvals, type TriggerKind, type TriggerPrompt, type TriggerValidationReport } from './triggers.js';
export { defaultQaHistory, findCatalogEntry, inspectQaHistory, inspectQaHistoryFile, isInside, isValidQaTargetName, loadQaCatalog, loadQaHistory, loadQaText, parseQaHistoryValue, QA_AGENT_CATEGORIES, QA_ASSET_DIR, QA_CATEGORY_VERDICTS, QA_HISTORY_DIR, QA_HISTORY_FILE, QA_PRIORITIES, QA_SKILL_CATEGORIES, QA_SKILL_VERDICTS, QA_SPEC_VERDICTS, QA_TARGET_SLUG, readRubricSection, resolveInside, resolveQaEnvironment, toPosix, type QaEnvironment, } from './assets.js';
export { formatStaticReport, runQaStatic } from './static.js';
export { formatAuditReport, historyKey, runQaAudit } from './audit.js';
export { buildQaContext, formatContextReport, type QaEvaluation } from './context.js';
export { formatQaCompareReport, runQaCompare, type CompareQaOptions } from './compare.js';
export { formatQaBaselineReport, writeQaBaseline, type QaBaselineOptions, type QaBaselineReport } from './baseline.js';
export { QA_LIMITS, trimUtf8, utf8Size, type QaTrimResult } from './limits.js';
export { formatRecordResult, recordQaResult, type QaRecordDimension, type RecordQaOptions } from './record.js';
export { formatValidationReport, QA_EXPECTED, validateQaAssets } from './validate.js';
export type * from './types.js';
