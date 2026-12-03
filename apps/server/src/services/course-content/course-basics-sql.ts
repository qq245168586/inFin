// Internal constants only. Never interpolate request identifiers or field names.
const ruleFields = ['stationRules', 'siteRules', 'set', 'Set', 'work', 'Work', 'rest', 'Rest', 'switch', 'Switch', 'port', 'Port', 'leader', 'Leader'];
function pick(expression: string, fields: readonly string[]) {
  return `(SELECT COALESCE(jsonb_object_agg(key,value), '{}'::jsonb) FROM jsonb_each(CASE WHEN jsonb_typeof(${expression})='object' THEN ${expression} ELSE '{}'::jsonb END)
    WHERE key IN (${fields.map(field => `'${field}'`).join(',')}))`;
}
function projectArray(expression: string, alias: string, projection: string) {
  return `CASE WHEN jsonb_typeof(${expression})='array' THEN
    (SELECT COALESCE(jsonb_agg(CASE WHEN jsonb_typeof(${alias}.item)='object' THEN ${projection} ELSE ${alias}.item END ORDER BY ordinal), '[]'::jsonb) FROM jsonb_array_elements(${expression}) WITH ORDINALITY AS ${alias}(item,ordinal))
    ELSE ${expression} END`;
}
const groups = projectArray("doc.script #> '{training,videoGroups}'", 'g', pick('g.item', ['id', 'screenCount']));
const screens = projectArray("p.item->'screens'", 's', pick('s.item', ['screenIndex', 'loopCount', 'stationRestSeconds', 'setConfigs']));
const pods = projectArray("doc.script #> '{training,pods}'", 'p', `${pick('p.item', ['videoGroupId', 'ending'])} || jsonb_build_object('screens',${screens})`);
const script = `${pick('doc.script', ['metadata', 'typeIds', ...ruleFields])} || jsonb_build_object('training',jsonb_build_object('pods',${pods},'videoGroups',${groups}))`;
// Summary keeps precisely the structures consumed by summarizeCourseScript and station rules.
const cards = projectArray("gs.item->'videoCards'", 'card', pick('card.item', ['actionId', 'actionName']));
const groupScreens = projectArray("g.item->'screens'", 'gs', `${pick('gs.item', ['screenIndex', 'layout'])} || jsonb_build_object('videoCards',${cards})`);
const summaryGroups = projectArray("doc.script #> '{training,videoGroups}'", 'g', `${pick('g.item', ['id', 'screenCount'])} || jsonb_build_object('screens',${groupScreens})`);
const summaryPods = projectArray("doc.script #> '{training,pods}'", 'p', `${pick('p.item', ['videoGroupId', 'ending', 'endingSeconds', 'stationFlow'])} || jsonb_build_object('screens',${screens})`);
const section = (name: string) => `jsonb_build_object('items',${projectArray(`doc.script #> '{sections,${name},items}'`, 'i', pick('i.item', ['seconds']))})`;
const summaryScript = `${pick('doc.script', ['metadata', 'typeIds', ...ruleFields])} || jsonb_build_object(
  'training',jsonb_build_object('pods',${summaryPods},'videoGroups',${summaryGroups}),
  'sections',jsonb_build_object('warmup',${section('warmup')},'cooldown',${section('cooldown')}))`;
const fallback = `doc.requires_text OR doc.script IS NULL OR jsonb_typeof(doc.script) <> 'object' OR doc.extra ? 'training' OR doc.extra ? 'sections'`;

/** Only used for DTO basics/options. Never used by full reads, checksums or saves. */
function columns(summary: boolean) { return `c.id, c.source_ordinal, c.field_order, c.null_arrays,
  c.name, c.creator, c.author, c.owner_username, c.create_time, c.update_time, c.version,
  c.description, c.topic, c.rotation_type, c.owner_package_id, c.metadata_text, c.station_rules_text,
  NULL::text AS summary_text, ${summary ? 'c.logo_media_text' : 'NULL::text AS logo_media_text'},
  ${pick('doc.extra', [...ruleFields, 'totalTime', 'trainingTime', 'restTime'])}::text AS extensions_text,
  CASE WHEN ${fallback} THEN NULL ELSE (${summary ? summaryScript : script})::text END AS serialized_script,
  (${fallback}) AS requires_full_course`; }
export const courseBasicsColumns = columns(false);
export const courseSummaryColumns = columns(true);
// PostgreSQL jsonb rejects escaped NUL/unpaired surrogates that the TEXT import and
// JavaScript engine preserve. Those rare records must take the lossless path.
const escapedUnicode = String.raw`$json_escape$\\u(0000|[dD][89aAbBcCdDeEfF][0-9a-fA-F]{2})$json_escape$`;
const requiresText = `(COALESCE(r.serialized_script ~ ${escapedUnicode}, false) OR c.extensions_text ~ ${escapedUnicode})`;
export const courseBasicsJoin = `LEFT JOIN LATERAL
  (SELECT CASE WHEN ${requiresText} THEN NULL ELSE r.serialized_script::jsonb END AS script,
    CASE WHEN ${requiresText} THEN '{}'::jsonb ELSE c.extensions_text::jsonb END AS extra,
    ${requiresText} AS requires_text) doc ON TRUE`;
