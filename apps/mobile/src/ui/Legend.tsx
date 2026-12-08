import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import type { ColorScale, MetricDef } from '@lows/core';
import { useTheme } from './theme';

/** Always-visible legend. States the data kind so a proxy is never mistaken for dBm. */
export function Legend({ scale, def, compact }: { scale: ColorScale; def: MetricDef; compact?: boolean }) {
  const t = useTheme();
  const kind = def.kind === 'active-test' ? 'Active test · not RF' : def.kind === 'rf-dbm' ? 'RF · measured/manual dBm' : def.kind === 'count' ? 'RF · count' : 'RF · derived';
  return (
    <View accessible accessibilityLabel={`Legend for ${def.label}. ${scale.legend.map((l) => l.label).join(', ')}`} style={{ backgroundColor: t.surface, borderRadius: 12, padding: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border, maxWidth: compact ? 220 : 280 }}>
      <Text style={{ color: t.text, fontWeight: '800', fontSize: 13 }} numberOfLines={2}>
        {def.short} <Text style={{ color: t.textFaint, fontWeight: '600' }}>({def.unit})</Text>
      </Text>
      <Text style={{ color: def.kind === 'active-test' ? t.warning : t.info, fontSize: 11, fontWeight: '700', marginBottom: 6 }}>{kind}</Text>
      {scale.legend.map((l) => (
        <View key={l.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 }}>
          <View style={{ width: 16, height: 11, borderRadius: 3, backgroundColor: l.color === 'transparent' ? undefined : l.color, borderWidth: l.color === 'transparent' ? 1 : 0, borderStyle: 'dashed', borderColor: t.textFaint }} />
          <Text style={{ color: t.textDim, fontSize: 12 }} maxFontSizeMultiplier={1.4}>
            {l.label}
          </Text>
        </View>
      ))}
    </View>
  );
}
