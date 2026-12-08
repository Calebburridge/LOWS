import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { applyApImport, base64ToBytes, parseApInventoryCsv, planApImport, utf8Decode } from '@lows/core';
import { projectStore, useProject } from '../state/project';
import { getPrefs } from '../state/prefs';
import { files } from '../platform/files';
import { Button, Field, Notice, Row, T, toast } from '../ui/components';

/** Import an AP list exported from a controller (CSV) into a site's AP inventory, with a preview first. */
export function ApCsvImport({ siteId, onDone }: { siteId: string; onDone: () => void }) {
  const { index } = useProject();
  const [text, setText] = useState('');
  const [source, setSource] = useState('pasted CSV');
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(() => (text.trim() ? parseApInventoryCsv(text) : null), [text]);
  const plan = useMemo(() => (parsed && !parsed.error ? planApImport(index.siteItems('ap', siteId), parsed.aps) : null), [parsed, index, siteId]);

  const choose = async () => {
    try {
      const doc = await files.pickDocument(['csv', 'txt']);
      if (!doc) return;
      setSource(doc.name);
      setText(utf8Decode(base64ToBytes(doc.base64)));
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const run = async () => {
    if (!plan || !projectStore.projectId) return;
    setBusy(true);
    try {
      const recs = applyApImport(plan, { projectId: projectStore.projectId, siteId, deviceId: getPrefs().deviceId, source });
      await projectStore.write(recs, 'import AP CSV');
      toast(`Imported ${plan.create.length} new and updated ${plan.update.length} access point(s)`, 'success');
      onDone();
    } catch (e) {
      toast(`Import failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <T dim>
        Choose a CSV exported from your controller, or paste it below. Expected columns: Name, IP Address, Mode, Type, 5GHz/2.4GHz Channel, Power, Utilization, Noise (any order; 6 GHz, MAC and Serial columns also work). APs are matched by name: existing ones keep
        their placement and notes; new ones are added unplaced.
      </T>
      <Row wrap>
        <Button small icon="file-upload-outline" kind="primary" title="Choose CSV file" onPress={() => void choose()} />
        {text ? <Button small kind="ghost" title="Clear" onPress={() => setText('')} /> : null}
      </Row>
      <Field label="CSV" value={text} onChangeText={(s) => { setText(s); setSource('pasted CSV'); }} multiline mono placeholder="Name,IP Address,Mode,Type,5GHz Channel,…" />
      {parsed?.error ? <Notice kind="danger">{parsed.error}</Notice> : null}
      {plan && parsed ? (
        <>
          <Notice kind="info">
            {`${parsed.aps.length} AP(s) in ${source}: ${plan.create.length} new, ${plan.update.length} will be updated.` +
              (plan.missing.length ? ` ${plan.missing.length} AP(s) already in this site are not in the file and will be left unchanged.` : '') +
              (parsed.ignored.length ? ` Ignored columns: ${parsed.ignored.join(', ')}.` : '')}
          </Notice>
          {parsed.warnings.length ? <Notice kind="warning">{parsed.warnings.slice(0, 10).join('\n') + (parsed.warnings.length > 10 ? `\n…and ${parsed.warnings.length - 10} more` : '')}</Notice> : null}
          <T faint size={12}>Utilization and noise are stored as controller-reported values (not measured by LOWS) and feed the Issues list.</T>
          <Button kind="primary" icon="check" title={`Import ${parsed.aps.length} access point(s)`} busy={busy} onPress={() => void run()} />
        </>
      ) : null}
    </View>
  );
}
