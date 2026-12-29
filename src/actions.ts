import pinnedContract from './contract.json' with { type: 'json' };
import { AssinafyClient, checkIdempotencyKey } from './client.js';
import { invariant } from './errors.js';
import { E164_PATTERN, EMAIL_PATTERN, ID_PATTERN, id, record, validate } from './validation.js';
import type { Schema } from './validation.js';
import type { Resource } from './types.js';

export const contract = pinnedContract;
export type ActionId = keyof typeof contract.actions;
type Input = { document_id?: string; template_id?: string; body?: Record<string, unknown>; idempotency_key?: string; expand?: readonly ('envelope_id' | 'envelope')[] };
const schemas = contract.schemas as Record<string, Schema>;

async function document(client: AssinafyClient, documentId: string, expand?: Input['expand']): Promise<Resource> {
  const account = await client.workspace();
  const result = await client.get<Resource>(`/documents/${id(documentId)}`, expand ? { expand: expand.join(',') } : undefined);
  invariant(record(result) && result.id === documentId, 'INVALID_RESPONSE', 'The document response has an unexpected ID.');
  invariant(result.account_id === account.id, 'WORKSPACE_ACCESS_DENIED', 'The document belongs to another workspace.');
  invariant(result.assignment === null || record(result.assignment) && typeof result.assignment.id === 'string' && ID_PATTERN.test(result.assignment.id),
    'INVALID_RESPONSE', 'The document response has an unexpected assignment.');
  return result;
}
async function template(client: AssinafyClient, templateId: string): Promise<Resource> {
  const rows = await client.list<Resource>(await client.accountPath('/templates'));
  const selected = rows.find(row => row.id === templateId);
  invariant(selected, 'TEMPLATE_NOT_FOUND', 'The template is not in the connected workspace.');
  return selected;
}
type Row = Record<string, unknown>;
function objectRows(value: unknown): Row[] {
  invariant(Array.isArray(value) && value.every(record), 'INVALID_INPUT', 'Expected an array of objects.');
  return value;
}
function checkExpiration(value: unknown, now: number): void {
  if (value === null || value === '' || value === 0 || value === '0') return;
  let time: number;
  if (Number.isInteger(value) || typeof value === 'string' && /^\d+$/.test(value)) {
    time = Number(value) * 1000;
  } else {
    invariant(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.test(value),
      'INVALID_INPUT', 'Use an ISO date, date-time or Unix seconds.');
    validate(value.slice(0, 10), { type: 'string', format: 'date' }, schemas, 'expires_at');
    const utc = value.length === 10 ? value + 'T23:59Z' : /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : value + 'Z';
    time = Date.parse(utc);
  }
  invariant(time >= now + 3_600_000 && time <= 4_294_967_295_000, 'INVALID_EXPIRATION',
    'Expiration must be at least an hour ahead and no later than 2106-02-07T06:28:15Z.');
}

function assignmentSigners(rows: Row[]) {
  const groups = Map.groupBy(rows, row => id(row.id, 'Signer ID').toLowerCase());
  for (const group of groups.values()) {
    if (group.length === 1) continue;
    const [first, second] = group;
    invariant(group.length === 2 && first && second && first.id === second.id && first.sign_as && second.sign_as && first.sign_as !== second.sign_as &&
      first.verification_method === second.verification_method && first.step === second.step &&
      first.embedded === second.embedded && JSON.stringify(first.notification_methods) === JSON.stringify(second.notification_methods),
    'INVALID_SIGNERS', 'A repeated signer needs two distinct capacities and matching signing settings.');
  }
  return groups;
}

function checkPlacements(entriesInput: unknown, pagesInput: unknown, groups: Map<string, Row[]>): Row[] {
  const entries = objectRows(entriesInput);
  const pages = new Map(objectRows(pagesInput ?? []).map(page => [page.id, page]));
  const placed = new Set<Row>();
  for (const entry of entries) {
    const page = pages.get(id(entry.page_id, 'Page ID'));
    invariant(page, 'INVALID_ENTRIES', 'The page does not belong to this document.');
    const fields = objectRows(entry.fields);
    for (const field of fields) {
      id(field.field_id, 'Field ID');
      const signerId = id(field.signer_id, 'Signer ID');
      const key = signerId.toLowerCase();
      let group = groups.get(key);
      if (!group) {
        const inferred = { id: signerId };
        group = [inferred];
        groups.set(key, group);
      }
      const signer = group.length === 1 ? group[0] : group.find(row => row.sign_as === field.sign_as);
      invariant(signer && signer.id === signerId, 'INVALID_ENTRIES', 'Match the field to its signer and signing capacity.');
      placed.add(signer);
      invariant(record(field.display_settings), 'INVALID_ENTRIES', 'Field placement geometry is required.');
      const geometry = field.display_settings;
      invariant(typeof page.width === 'number' && typeof page.height === 'number' &&
        Number(geometry.left) + Number(geometry.width) <= page.width && Number(geometry.top) + Number(geometry.height) <= page.height,
      'INVALID_ENTRIES', 'The field placement must fit inside the document page.');
    }
  }
  invariant(placed.size && [...groups.values()].every(group => group.every(row => placed.has(row))),
    'INVALID_ENTRIES', 'Every collect signer and capacity must own a field.');
  return [...placed];
}

function validateSigning(rows: Row[]): void {
  invariant(rows.length > 0, 'INVALID_SIGNERS', 'Add at least one signer.');
  for (const row of rows) {
    if (row.id !== undefined) id(row.id, 'Signer ID');
    const notifications = row.notification_methods;
    if (notifications !== undefined) invariant(Array.isArray(notifications) && notifications.length <= 1 &&
      notifications.every(channel => channel === 'Email' || channel === 'Whatsapp'), 'INVALID_NOTIFICATION', 'Choose a single notification channel.');
    const channel = Array.isArray(notifications) ? notifications[0] : undefined;
    const verification = row.verification_method ?? channel ?? 'Email';
    invariant(row.embedded !== true || ['Email', 'Whatsapp'].includes(String(verification)),
      'INVALID_VERIFICATION', 'Embedded signing supports Email or Whatsapp verification.');
    invariant(!channel || ['DigitalCertificate', 'IdDocumentFaceMatchBasic'].includes(String(verification)) || channel === verification,
      'INVALID_NOTIFICATION', 'Verification and notification channels must match.');
    if (row.step !== undefined) invariant(Number.isInteger(row.step) && Number(row.step) > 0,
      'INVALID_STEPS', 'Signing steps must be positive integers.');
  }
  if (rows.some(row => row.step !== undefined)) {
    invariant(rows.every(row => row.step !== undefined), 'INVALID_STEPS', 'Set a step for every signer or leave every step empty.');
    const steps = [...new Set(rows.map(row => Number(row.step)))].sort((a, b) => a - b);
    invariant(steps.every((step, i) => step === i + 1), 'INVALID_STEPS', 'Signing steps must start at one without gaps.');
  }
  for (const row of rows.filter(row => row.verification_method === 'DigitalCertificate')) {
    invariant(rows.filter(other => (other.step ?? 1) === (row.step ?? 1)).length === 1,
      'INVALID_STEPS', 'Each digital certificate signer must be alone in its signing step.');
  }
}
function validateHiddenSigners(rows: Row[], body: Row): void {
  invariant(body.hide_signer_count !== true || body.hide_signers === true, 'INVALID_INPUT', 'Hide the signers before hiding their count.');
  invariant(body.hide_signers !== true || rows.every(row => row.verification_method !== 'DigitalCertificate'),
    'INVALID_VERIFICATION', 'Digital certificate signers cannot be hidden from each other.');
}
function validateDigitalCertificateMethod(rows: Row[], method: unknown): void {
  invariant(method === 'virtual' || rows.every(row => row.verification_method !== 'DigitalCertificate'),
    'DIGITAL_CERTIFICATE_REQUIRES_VIRTUAL', 'Digital certificate signers require a virtual assignment without placed fields.');
}
async function verifyContacts(client: AssinafyClient, rows: Row[], copies: string[] = [], signingRows = rows): Promise<void> {
  const requested = [...rows.filter(row => row.id !== undefined).map(row => id(row.id, 'Signer ID')), ...copies.map(value => id(value, 'Copy receiver ID'))];
  const existing = new Map((await client.list<Resource>(await client.accountPath('/signers'))).map(row => [row.id, row]));
  const byEmail = new Map<string, Resource>();
  for (const contact of existing.values()) if (typeof contact.email === 'string') byEmail.set(contact.email.toLowerCase(), contact);
  invariant(requested.every(value => existing.has(value)), 'SIGNER_NOT_FOUND', 'Every signer and copy receiver must exist in the connected workspace.');
  const contacts = new Map<Row, Row>();
  for (const row of rows) {
    if (row.id !== undefined) { contacts.set(row, existing.get(String(row.id))!); continue; }
    invariant(typeof row.email === 'string' && EMAIL_PATTERN.test(row.email), 'INVALID_CONTACT', 'Provide an existing signer ID or a valid email.');
    invariant(typeof row.name === 'string' && row.name.trim(), 'INVALID_CONTACT', 'An inline signer needs a name.');
    if (row.whatsapp_phone_number !== undefined) invariant(E164_PATTERN.test(String(row.whatsapp_phone_number)),
      'INVALID_PHONE', 'Use an E.164 WhatsApp number, including + and country code.');
    contacts.set(row, byEmail.get(row.email.toLowerCase()) ?? row);
  }
  for (const row of signingRows) {
    const contact = contacts.get(row)!;
    const notifications = row.notification_methods as string[] | undefined;
    const channel = notifications?.[0] ?? (row.verification_method === 'Whatsapp' ? 'Whatsapp' : 'Email');
    invariant(channel !== 'Whatsapp' || row.id !== undefined || row.whatsapp_phone_number !== undefined,
      'INVALID_CONTACT', 'An inline WhatsApp signer needs a phone number.');
    invariant(channel === 'Whatsapp' ? typeof contact.whatsapp_phone_number === 'string' && E164_PATTERN.test(contact.whatsapp_phone_number) :
      typeof contact.email === 'string' && EMAIL_PATTERN.test(contact.email),
    'INVALID_CONTACT', 'The signer needs a valid contact for the selected notification channel.');
    if (row.verification_method === 'DigitalCertificate' || row.verification_method === 'IdDocumentFaceMatchBasic') {
      const pattern = row.verification_method === 'IdDocumentFaceMatchBasic' ? /^\d{11}$/ : /^(?:\d{11}|[A-Z0-9]{12}\d{2})$/;
      invariant(typeof contact.government_id === 'string' && pattern.test(contact.government_id),
        'INVALID_GOVERNMENT_ID', 'Biometric signers need a normalized CPF; digital certificate signers need a normalized CPF or CNPJ.');
    }
  }
}
export async function runAction(action: ActionId, client: AssinafyClient, input: Input = {}): Promise<Resource> {
  invariant(Object.hasOwn(contract.actions, action), 'UNKNOWN_ACTION', 'Unknown action.');
  const definition = contract.actions[action];
  invariant(record(input) && Object.keys(input).every(key => ['body', ...(definition.path.includes('{documentId}') ? ['document_id'] : []),
    ...(definition.path.includes('{templateId}') ? ['template_id'] : []),
    action === 'get_document' ? 'expand' : 'idempotency_key'].includes(key)), 'INVALID_INPUT', 'Unknown action input.');
  if (input.idempotency_key !== undefined) checkIdempotencyKey(input.idempotency_key);
  if (input.expand !== undefined) validate(input.expand, { type: 'array', items: { type: 'string', enum: ['envelope_id', 'envelope'] } }, schemas);
  let body = input.body === undefined ? {} : input.body;
  if (action === 'request_signatures' && record(body) && Object.hasOwn(body, 'copy_receivers')) {
    invariant(!Object.hasOwn(body, 'copy_receiver_ids') && [Object.prototype, null].includes(Object.getPrototypeOf(body)),
      'INVALID_INPUT', 'Use copy_receiver_ids only.');
    const { copy_receivers, ...fields } = body;
    body = { ...fields, copy_receiver_ids: copy_receivers };
  }
  validate(body, definition.input as Schema, schemas);
  if (action === 'get_document') return document(client, id(input.document_id, 'Document ID'), input.expand);

  if (body.expires_at !== undefined) checkExpiration(body.expires_at, (client.runtime.now ?? Date.now)());
  if (action === 'create_signer') {
    invariant(typeof body.full_name === 'string' && body.full_name.trim(), 'INVALID_INPUT', 'Full name is required.');
    if (body.whatsapp_phone_number != null) invariant(E164_PATTERN.test(String(body.whatsapp_phone_number)),
      'INVALID_PHONE', 'Use an E.164 WhatsApp number, including + and country code.');
    return client.post<Resource>(await client.accountPath('/signers'), body, input.idempotency_key);
  }

  const rows = objectRows(body.signers ?? []);
  let path: string;
  if (action === 'create_document_from_template') {
    const templateId = id(input.template_id, 'Template ID');
    const selected = await template(client, templateId);
    invariant(String(selected.status).toLowerCase() === 'ready', 'TEMPLATE_NOT_READY', 'The template must be ready before sending.');
    const roles = objectRows(selected.roles);
    const nonEditors = roles.filter(role => String(role.assignment_type).toLowerCase() !== 'editor');
    const roleIds = rows.map(row => id(row.role_id, 'Role ID'));
    const signingRoles = new Set(nonEditors.filter(role => String(role.assignment_type).toLowerCase() === 'signer').map(role => role.id));
    const copyIds = roleIds.filter(value => !signingRoles.has(value));
    invariant(signingRoles.size > 0 && new Set(copyIds).size === copyIds.length &&
      roleIds.every(value => nonEditors.some(role => role.id === value)) && [...signingRoles].every(value => roleIds.includes(String(value))),
    'INVALID_ROLE_MAPPING', 'Map every signing role; each copy role is optional and takes one contact.');
    const signingRows = rows.filter(row => signingRoles.has(row.role_id));
    validateSigning(signingRows);
    validateHiddenSigners(signingRows, body);
    const placements = objectRows(selected.pages ?? []).flatMap(page => objectRows(page.fields ?? []));
    const placedSigners = new Set(placements.filter(field => signingRoles.has(field.role_id)).map(field => field.role_id));
    validateDigitalCertificateMethod(signingRows, placedSigners.size ? 'collect' : 'virtual');
    invariant(!placedSigners.size || [...signingRoles].every(role => placedSigners.has(role)), 'INVALID_ENTRIES', 'Every signing role needs a field in a collect template.');
    const editorRoles = new Set(roles.filter(role => String(role.assignment_type).toLowerCase() === 'editor').map(role => role.id));
    const editorIds = new Set(placements.filter(field => editorRoles.has(field.role_id)).map(field => field.field_id));
    const fields = objectRows(body.editor_fields ?? []);
    invariant(fields.length === editorIds.size && fields.every(field => editorIds.has(field.field_id) && (typeof field.value !== 'string' || field.value.trim())) &&
      new Set(fields.map(field => field.field_id)).size === fields.length,
      'INVALID_EDITOR_FIELDS', 'Supply every editor field exactly once with a non-empty value.');
    if (body.tags !== undefined) invariant((body.tags as string[]).every(tag => {
      const length = [...tag.trim().replace(/\s+/g, ' ')].length;
      return length > 0 && length <= 64;
    }), 'INVALID_INPUT', 'Tags must contain 1–64 characters.');
    if (body.team_id) {
      id(body.team_id, 'Team ID');
      invariant(!selected.team_id || body.team_id === selected.team_id, 'INVALID_INPUT', 'Use the template’s team.');
    }
    await verifyContacts(client, rows, [], signingRows);
    path = await client.accountPath(`/templates/${templateId}/documents`);
  } else {
    const signerIds = body.signer_ids as string[] | undefined;
    invariant(!signerIds || !rows.length && body.method !== 'collect', 'INVALID_SIGNERS', 'Use signer_ids only for a virtual request without signers.');
    const groups = assignmentSigners(signerIds?.map(value => ({ id: value })) ?? rows);
    const signingRows = Array.from(groups.values(), group => group[0]!);
    if (rows.length || body.method !== 'collect') validateSigning(signingRows);
    validateDigitalCertificateMethod(signingRows, body.method ?? 'virtual');
    validateHiddenSigners(signingRows, body);
    const approvers = objectRows(body.approvers ?? []);
    invariant(new Set(approvers.map(row => id(row.id, 'Approver ID').toLowerCase())).size === approvers.length,
      'INVALID_SIGNERS', 'Choose distinct approvers.');
    invariant(!approvers.length || rows.length, 'INVALID_SIGNERS', 'Approvers require at least one entry in signers.');
    const documentId = id(input.document_id, 'Document ID');
    path = `/documents/${documentId}/assignments`;
    const selected = await document(client, documentId);
    // The service returns the assignment this key created, or rejects a key that did not create it.
    if (selected.assignment !== null && input.idempotency_key !== undefined) return client.post<Resource>(path, body, input.idempotency_key);
    invariant(selected.assignment === null, 'ALREADY_SENT', 'The document already has a signature request.');
    invariant(['uploaded', 'metadata_processing', 'metadata_ready'].includes(String(selected.status)), 'DOCUMENT_NOT_READY', 'The document cannot be sent in its current state.');
    let contacts = signingRows;
    if (body.method === 'collect') {
      invariant(selected.status === 'metadata_ready', 'DOCUMENT_NOT_READY', 'Collect mode requires processed document pages.');
      contacts = checkPlacements(body.entries, selected.pages, groups);
    }
    await verifyContacts(client, [...contacts, ...approvers], body.copy_receiver_ids as string[] | undefined);
  }
  return client.post<Resource>(path, body, input.idempotency_key);
}

export type ListId = 'documents' | 'signers' | 'templates' | 'fields' | 'template_roles' | 'editor_fields' | 'document_pages';
export async function loadOptions(list: ListId, client: AssinafyClient, parentId?: string): Promise<{ value: string; label: string }[]> {
  if (['documents', 'signers', 'templates', 'fields'].includes(list)) {
    const rows = await client.list<Resource>(await client.accountPath(`/${list}`), list === 'fields' ? { include_standard: 1 } : {});
    return rows.map(row => ({ value: row.id, label: String(row.name ?? row.full_name ?? row.email ?? row.id) }));
  }
  if (list === 'document_pages') {
    const selected = await document(client, id(parentId, 'Document ID'));
    return objectRows(selected.pages ?? []).map((page, i) => ({ value: id(page.id), label: `Page ${page.number ?? i + 1}` }));
  }
  invariant(list === 'template_roles' || list === 'editor_fields', 'UNKNOWN_LIST', 'Unknown options list.');
  const selected = await template(client, id(parentId, 'Template ID'));
  const roles = objectRows(selected.roles);
  if (list === 'template_roles') return roles.filter(role => String(role.assignment_type).toLowerCase() !== 'editor')
    .map(role => ({ value: id(role.id), label: String(role.name ?? role.id) }));
  const editors = new Set(roles.filter(role => String(role.assignment_type).toLowerCase() === 'editor').map(role => role.id));
  const fields = objectRows(selected.pages ?? []).flatMap(page => objectRows(page.fields ?? [])).filter(field => editors.has(field.role_id));
  return [...new Map(fields.map(field => [id(field.field_id), { value: id(field.field_id), label: String(field.label ?? field.field_id) }])).values()];
}
