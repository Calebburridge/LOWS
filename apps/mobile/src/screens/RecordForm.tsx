import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { coerceField, FORMS, validateField, type AnyRecord, type ApRecord, type Band, type FieldDef, type RadioConfig, type SiteStoreKind } from '@lows/core';
import { projectStore } from '../state/project';
import { Button, Card, Field, IconButton, Notice, Row, Segmented, T, Toggle, confirm } from '../ui/components';

function toRaw(f: FieldDef, v: unknown): string | boolean {
  if (f.type === 'bool') return v === true;
  if (v == null) return '';
  if (Array.isArray(v)) return v.join('\n');
  return String(v);
}

/** Generic editor for network-store records, driven by the field definitions in @lows/core. */
export function RecordForm({ kind, record, siteId, onDone }: { kind: SiteStoreKind | 'site'; record?: AnyRecord; siteId: string; onDone: () => void }) {
  const def = FORMS[kind]!;
  const [raw, setRaw] = useState<Record<string, string | boolean>>(() => Object.fromEntries(def.fields.map((f) => [f.key, toRaw(f, record ? (record as unknown as Record<string, unknown>)[f.key] : f.key === 'status' ? 'installed' : f.key === 'security' ? 'wpa2-personal' : undefined)])));
  const [radios, setRadios] = useState<RadioConfig[]>(() => (record && record.kind === 'ap' ? ((record as ApRecord).radios ?? []) : kind === 'ap' ? [{ band: '2.4', channel: 1, widthMHz: 20, txPowerDbm: 8, enabled: true }, { band: '5', channel: 36, widthMHz: 40, txPowerDbm: 14, enabled: true }] : []));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const sections = useMemo(() => {
    const out: { title?: string; fields: FieldDef[] }[] = [];
    for (const f of def.fields) {
      if (f.section || out.length === 0) out.push({ title: f.section, fields: [] });
      out[out.length - 1]!.fields.push(f);
    }
    return out;
  }, [def]);

  const save = () => {
    const errs: Record<string, string> = {};
    const data: Record<string, unknown> = {};
    for (const f of def.fields) {
      const e = validateField(f, raw[f.key]);
      if (e) errs[f.key] = e;
      data[f.key] = coerceField(f, raw[f.key]);
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (kind === 'ap') data.radios = radios;
    if (record) projectStore.update(record, data as Partial<AnyRecord>, `edit ${def.title}`);
    else if (kind === 'site') projectStore.create('site', data as never, 'add site');
    else projectStore.create(kind, { ...(data as object), siteId } as never, `add ${def.title}`);
    onDone();
  };

  return (
    <View>
      {Object.keys(errors).length ? <Notice kind="danger">Please fix the highlighted fields.</Notice> : null}
      {sections.map((s, i) => (
        <View key={i} style={{ marginBottom: 8 }}>
          {s.title ? (
            <T bold dim size={13} style={{ marginBottom: 6, marginTop: 6 }}>
              {s.title.toUpperCase()}
            </T>
          ) : null}
          {s.fields.map((f) =>
            f.type === 'bool' ? (
              <Toggle key={f.key} label={f.label} value={raw[f.key] === true} onChange={(v) => setRaw({ ...raw, [f.key]: v })} help={f.help} />
            ) : f.type === 'select' ? (
              <Segmented key={f.key} small label={f.label} value={String(raw[f.key] ?? '')} options={(f.options ?? []).map((o) => ({ value: o.value, label: o.label }))} onChange={(v) => setRaw({ ...raw, [f.key]: v })} />
            ) : (
              <Field
                key={f.key}
                label={f.label + (f.required ? ' *' : '')}
                value={String(raw[f.key] ?? '')}
                onChangeText={(v) => setRaw({ ...raw, [f.key]: v })}
                placeholder={f.placeholder ?? (f.type === 'date' ? 'YYYY-MM-DD' : undefined)}
                keyboardType={f.type === 'number' ? 'decimal-pad' : f.type === 'ip' ? 'numbers-and-punctuation' : 'default'}
                multiline={f.type === 'multiline' || f.type === 'list'}
                unit={f.unit}
                help={f.help}
                error={errors[f.key]}
                mono={f.type === 'mac' || f.type === 'ip' || f.type === 'list'}
              />
            ),
          )}
        </View>
      ))}
      {kind === 'ap' ? <RadiosEditor radios={radios} onChange={setRadios} /> : null}
      <Row style={{ justifyContent: 'flex-end', marginTop: 8 }} wrap>
        {record ? (
          <Button
            kind="danger"
            title="Delete"
            icon="delete"
            onPress={async () => {
              if (await confirm(`Delete ${def.title}?`, 'This can be undone right after.', 'Delete', true)) {
                projectStore.remove(record, `delete ${def.title}`);
                onDone();
              }
            }}
          />
        ) : null}
        <Button kind="ghost" title="Cancel" onPress={onDone} />
        <Button kind="primary" title="Save" onPress={save} />
      </Row>
    </View>
  );
}

function RadiosEditor({ radios, onChange }: { radios: RadioConfig[]; onChange: (r: RadioConfig[]) => void }) {
  const set = (i: number, patch: Partial<RadioConfig>) => onChange(radios.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? undefined : Number(s));
  return (
    <View style={{ gap: 8 }}>
      <T bold dim size={13}>RADIOS</T>
      {radios.map((r, i) => (
        <Card key={i} style={{ gap: 4 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Segmented small value={r.band} onChange={(b: Band) => set(i, { band: b })} options={[{ value: '2.4', label: '2.4 GHz' }, { value: '5', label: '5 GHz' }, { value: '6', label: '6 GHz' }]} />
            <IconButton icon="delete-outline" label="Remove radio" onPress={() => onChange(radios.filter((_, j) => j !== i))} />
          </Row>
          <Row gap={2}>
            <View style={{ flex: 1 }}>
              <Field label="Channel" value={r.channel != null ? String(r.channel) : ''} onChangeText={(s) => set(i, { channel: num(s) })} keyboardType="numeric" />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Width" unit="MHz" value={r.widthMHz != null ? String(r.widthMHz) : ''} onChangeText={(s) => set(i, { widthMHz: num(s) })} keyboardType="numeric" />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Tx power" unit="dBm" value={r.txPowerDbm != null ? String(r.txPowerDbm) : ''} onChangeText={(s) => set(i, { txPowerDbm: num(s) })} keyboardType="numbers-and-punctuation" />
            </View>
          </Row>
          <Toggle label="Enabled" value={r.enabled !== false} onChange={(v) => set(i, { enabled: v })} />
        </Card>
      ))}
      <Button small icon="plus" title="Add radio" onPress={() => onChange([...radios, { band: '6', channel: 37, widthMHz: 80, txPowerDbm: 14, enabled: true }])} />
    </View>
  );
}
