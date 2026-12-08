import React, { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { radius, space, useTheme } from './theme';

export type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color?: string }) {
  const t = useTheme();
  return <MaterialCommunityIcons name={name} size={size} color={color ?? t.text} />;
}

export function T({ children, style, dim, faint, bold, size, mono, numberOfLines, selectable }: { children: ReactNode; style?: StyleProp<TextStyle>; dim?: boolean; faint?: boolean; bold?: boolean; size?: number; mono?: boolean; numberOfLines?: number; selectable?: boolean }) {
  const t = useTheme();
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      style={[
        { color: dim ? t.textDim : faint ? t.textFaint : t.text, fontSize: size ?? 15, fontWeight: bold ? '700' : '400' },
        mono && { fontFamily: Platform.select({ ios: 'Menlo', web: 'Consolas, ui-monospace, monospace', default: 'monospace' }), fontSize: (size ?? 15) - 1 },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function H({ children, level = 2, style }: { children: ReactNode; level?: 1 | 2 | 3; style?: StyleProp<TextStyle> }) {
  const t = useTheme();
  const size = level === 1 ? 26 : level === 2 ? 20 : 16;
  return (
    <Text accessibilityRole="header" style={[{ color: t.text, fontSize: size, fontWeight: '800', marginBottom: space(2) }, style]}>
      {children}
    </Text>
  );
}

type BtnKind = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({ title, onPress, kind = 'secondary', icon, disabled, busy, small, style, accessibilityHint }: { title: string; onPress: () => void; kind?: BtnKind; icon?: IconName; disabled?: boolean; busy?: boolean; small?: boolean; style?: StyleProp<ViewStyle>; accessibilityHint?: string }) {
  const t = useTheme();
  const bg = kind === 'primary' ? t.primary : kind === 'danger' ? t.danger : kind === 'ghost' ? 'transparent' : t.surface2;
  const fg = kind === 'primary' ? t.primaryText : kind === 'danger' ? '#fff' : t.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space(2),
          backgroundColor: bg,
          borderRadius: radius.md,
          paddingHorizontal: small ? space(3) : space(4),
          minHeight: small ? 34 : 44,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
          borderWidth: kind === 'ghost' ? 1 : 0,
          borderColor: t.border,
        },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} size="small" /> : icon ? <Icon name={icon} color={fg} size={small ? 16 : 20} /> : null}
      <Text style={{ color: fg, fontWeight: '700', fontSize: small ? 13 : 15 }}>{title}</Text>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, active, size = 22, disabled, color }: { icon: IconName; onPress: () => void; label: string; active?: boolean; size?: number; disabled?: boolean; color?: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: radius.md,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? t.primary : pressed ? t.surface2 : 'transparent',
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Icon name={icon} size={size} color={active ? t.primaryText : (color ?? t.text)} />
    </Pressable>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const t = useTheme();
  return <View style={[{ backgroundColor: t.surface, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: t.border, padding: padded ? space(4) : 0 }, style]}>{children}</View>;
}

export function Row({ children, style, gap = 2, wrap }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space(gap), flexWrap: wrap ? 'wrap' : 'nowrap' }, style]}>{children}</View>;
}

export function Badge({ text, color, bg }: { text: string; color?: string; bg?: string }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: bg ?? t.surface2, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' }}>
      <Text style={{ color: color ?? t.textDim, fontSize: 12, fontWeight: '700' }} maxFontSizeMultiplier={1.4}>
        {text}
      </Text>
    </View>
  );
}

export function Field({ label, value, onChangeText, placeholder, keyboardType, multiline, unit, help, error, autoFocus, secure, mono, onSubmit }: { label: string; value: string; onChangeText: (s: string) => void; placeholder?: string; keyboardType?: 'default' | 'numeric' | 'decimal-pad' | 'numbers-and-punctuation' | 'url'; multiline?: boolean; unit?: string; help?: string; error?: string | null; autoFocus?: boolean; secure?: boolean; mono?: boolean; onSubmit?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ marginBottom: space(3) }}>
      <Text style={{ color: t.textDim, fontSize: 13, fontWeight: '600', marginBottom: 4 }}>{label}</Text>
      <Row gap={2}>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={t.textFaint}
          keyboardType={keyboardType}
          multiline={multiline}
          autoFocus={autoFocus}
          secureTextEntry={secure}
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={onSubmit}
          style={{
            flex: 1,
            color: t.text,
            backgroundColor: t.surface2,
            borderRadius: radius.sm,
            borderWidth: 1,
            borderColor: error ? t.danger : t.border,
            paddingHorizontal: space(3),
            paddingVertical: Platform.OS === 'ios' ? 10 : 8,
            minHeight: multiline ? 80 : 42,
            fontSize: 15,
            textAlignVertical: multiline ? 'top' : 'center',
            fontFamily: mono ? Platform.select({ ios: 'Menlo', web: 'Consolas, monospace', default: 'monospace' }) : undefined,
          }}
        />
        {unit ? <Text style={{ color: t.textDim, minWidth: 30 }}>{unit}</Text> : null}
      </Row>
      {error ? <Text style={{ color: t.danger, fontSize: 12, marginTop: 3 }}>{error}</Text> : help ? <Text style={{ color: t.textFaint, fontSize: 12, marginTop: 3 }}>{help}</Text> : null}
    </View>
  );
}

export function Segmented<V extends string>({ value, options, onChange, label, small }: { value: V; options: { value: V; label: string; icon?: IconName }[]; onChange: (v: V) => void; label?: string; small?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ marginBottom: label ? space(3) : 0 }}>
      {label ? <Text style={{ color: t.textDim, fontSize: 13, fontWeight: '600', marginBottom: 4 }}>{label}</Text> : null}
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={o.label}
              onPress={() => onChange(o.value)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: small ? 10 : 12, minHeight: small ? 32 : 38, borderRadius: 99, backgroundColor: on ? t.primary : t.surface2, borderWidth: 1, borderColor: on ? t.primary : t.border }}
            >
              {o.icon ? <Icon name={o.icon} size={16} color={on ? t.primaryText : t.text} /> : null}
              <Text style={{ color: on ? t.primaryText : t.text, fontWeight: '600', fontSize: small ? 13 : 14 }} maxFontSizeMultiplier={1.5}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Toggle({ label, value, onChange, help }: { label: string; value: boolean; onChange: (v: boolean) => void; help?: string }) {
  const t = useTheme();
  return (
    <View style={{ marginBottom: space(3) }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={{ color: t.text, fontSize: 15, flex: 1 }}>{label}</Text>
        <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: t.primary, false: t.border }} />
      </Row>
      {help ? <Text style={{ color: t.textFaint, fontSize: 12, marginTop: 2 }}>{help}</Text> : null}
    </View>
  );
}

export function ListItem({ title, subtitle, icon, right, onPress, selected, onLongPress, accessibilityLabel }: { title: string; subtitle?: string; icon?: IconName; right?: ReactNode; onPress?: () => void; selected?: boolean; onLongPress?: () => void; accessibilityLabel?: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel ?? [title, subtitle].filter(Boolean).join(', ')}
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(3), paddingHorizontal: space(3), borderRadius: radius.md, backgroundColor: selected ? t.surface2 : pressed ? t.surface2 : 'transparent' })}
    >
      {icon ? <Icon name={icon} color={selected ? t.primary : t.textDim} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: selected ? '700' : '500' }} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={{ color: t.textFaint, fontSize: 12.5 }} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </Pressable>
  );
}

export function Sheet({ visible, onClose, title, children, footer, wide }: { visible: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const t = useTheme();
  const { width, height } = useWindowDimensions();
  const isWide = width >= 700;
  return (
    <Modal visible={visible} transparent animationType={isWide ? 'fade' : 'slide'} onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View style={{ flex: 1, backgroundColor: t.overlay, justifyContent: isWide ? 'center' : 'flex-end', alignItems: 'center' }}>
        <Pressable accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: t.surface,
            width: isWide ? Math.min(wide ? 760 : 560, width - 40) : '100%',
            maxHeight: isWide ? height * 0.88 : height * 0.92,
            borderRadius: radius.xl,
            borderBottomLeftRadius: isWide ? radius.xl : 0,
            borderBottomRightRadius: isWide ? radius.xl : 0,
            overflow: 'hidden',
          }}
        >
          <Row style={{ justifyContent: 'space-between', paddingHorizontal: space(4), paddingTop: space(3), paddingBottom: space(2), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }}>
            <Text accessibilityRole="header" style={{ color: t.text, fontSize: 18, fontWeight: '800', flex: 1 }} numberOfLines={1}>
              {title}
            </Text>
            <IconButton icon="close" label="Close" onPress={onClose} />
          </Row>
          <ScrollView contentContainerStyle={{ padding: space(4) }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={{ padding: space(3), borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border, flexDirection: 'row', gap: space(2), justifyContent: 'flex-end', flexWrap: 'wrap' }}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

export function Empty({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', padding: space(8), gap: space(2) }}>
      <Icon name={icon} size={44} color={t.textFaint} />
      <Text style={{ color: t.text, fontSize: 17, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
      {body ? <Text style={{ color: t.textDim, textAlign: 'center', maxWidth: 440 }}>{body}</Text> : null}
      {action}
    </View>
  );
}

export function Notice({ kind = 'info', children, icon }: { kind?: 'info' | 'warning' | 'danger' | 'success'; children: ReactNode; icon?: IconName }) {
  const t = useTheme();
  const c = kind === 'warning' ? t.warning : kind === 'danger' ? t.danger : kind === 'success' ? t.success : t.info;
  return (
    <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: space(2), padding: space(3), borderRadius: radius.md, borderWidth: 1, borderColor: c, backgroundColor: t.surface, marginBottom: space(3) }}>
      <Icon name={icon ?? (kind === 'success' ? 'check-circle' : kind === 'info' ? 'information' : 'alert')} color={c} size={18} />
      <View style={{ flex: 1 }}>{typeof children === 'string' ? <Text style={{ color: t.text, fontSize: 13.5 }}>{children}</Text> : children}</View>
    </View>
  );
}

// --- Toasts ---------------------------------------------------------------

type ToastMsg = { id: number; text: string; kind: 'info' | 'error' | 'success'; action?: { label: string; onPress: () => void } };
let toastSeq = 0;
const toastListeners = new Set<(m: ToastMsg) => void>();

export function toast(text: string, kind: ToastMsg['kind'] = 'info', action?: ToastMsg['action']) {
  const m = { id: ++toastSeq, text, kind, action };
  toastListeners.forEach((l) => l(m));
}

export function ToastHost() {
  const t = useTheme();
  const [msgs, setMsgs] = useState<ToastMsg[]>([]);
  useEffect(() => {
    const l = (m: ToastMsg) => {
      setMsgs((cur) => [...cur.slice(-2), m]);
      setTimeout(() => setMsgs((cur) => cur.filter((x) => x.id !== m.id)), m.action ? 6000 : 3500);
    };
    toastListeners.add(l);
    return () => {
      toastListeners.delete(l);
    };
  }, []);
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 24, alignItems: 'center', gap: 8 }}>
      {msgs.map((m) => (
        <View key={m.id} accessibilityLiveRegion="polite" accessibilityRole="alert" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: 560, marginHorizontal: 16, backgroundColor: m.kind === 'error' ? t.danger : t.dark ? '#E9EEF9' : '#0B1530', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, elevation: 6 }}>
          <Text style={{ color: m.kind === 'error' ? '#fff' : t.dark ? '#0B1530' : '#fff', flexShrink: 1 }}>{m.text}</Text>
          {m.action ? (
            <Pressable accessibilityRole="button" onPress={() => { m.action!.onPress(); setMsgs((cur) => cur.filter((x) => x.id !== m.id)); }}>
              <Text style={{ color: m.kind === 'error' ? '#fff' : '#2CC7E4', fontWeight: '800' }}>{m.action.label}</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </View>
  );
}

// --- Confirm dialog ---------------------------------------------------------

type ConfirmReq = { title: string; body: string; confirm: string; danger?: boolean; resolve: (v: boolean) => void };
let confirmListener: ((r: ConfirmReq) => void) | null = null;

export function confirm(title: string, body: string, confirmLabel = 'OK', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    if (!confirmListener) return resolve(false);
    confirmListener({ title, body, confirm: confirmLabel, danger, resolve });
  });
}

export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmReq | null>(null);
  useEffect(() => {
    confirmListener = setReq;
    return () => {
      confirmListener = null;
    };
  }, []);
  const done = (v: boolean) => {
    req?.resolve(v);
    setReq(null);
  };
  return (
    <Sheet
      visible={!!req}
      onClose={() => done(false)}
      title={req?.title ?? ''}
      footer={
        <>
          <Button title="Cancel" kind="ghost" onPress={() => done(false)} />
          <Button title={req?.confirm ?? 'OK'} kind={req?.danger ? 'danger' : 'primary'} onPress={() => done(true)} />
        </>
      }
    >
      <T>{req?.body ?? ''}</T>
    </Sheet>
  );
}

export function useIsWide() {
  const { width } = useWindowDimensions();
  return width >= 900;
}
