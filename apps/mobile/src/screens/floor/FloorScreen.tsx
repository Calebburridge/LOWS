import React, { useState } from 'react';
import { View } from 'react-native';
import { useNav } from '../../state/nav';
import { Button, Empty, Row, toast } from '../../ui/components';
import { isDesktop } from '../../platform/desktop';
import { useFloorData, type FloorData } from './common';
import { SurveyMode } from './SurveyMode';
import { HeatmapMode } from './HeatmapMode';
import { ApMode, GeorefMode, PlanMode, ScaleMode, WallsMode, replacePlan } from './ToolModes';

export function FloorScreen({ floorId }: { floorId: string }) {
  const d = useFloorData(floorId);
  const mode = useNav((s) => s.mode);
  const [busy, setBusy] = useState(false);
  if (!d.floor || !d.site) return <Empty icon="layers-off" title="Floor not found" body="It may have been deleted." />;
  if (!d.floor.plan) {
    const run = (src: 'library' | 'camera' | 'file' | 'blank') => {
      setBusy(true);
      replacePlan(floorId, src)
        .catch((e) => toast((e as Error).message, 'error'))
        .finally(() => setBusy(false));
    };
    return (
      <Empty
        icon="floor-plan"
        title={`Add a floor plan for ${d.floor.name}`}
        body="Import a PNG/JPG drawing, photograph a posted evacuation map, or start on a blank 1 m grid. On Windows you can also import a PDF (first page)."
        action={
          <View style={{ gap: 8, marginTop: 12 }}>
            <Row wrap style={{ justifyContent: 'center' }}>
              {!isDesktop() ? <Button kind="primary" icon="image" title="From Photos" busy={busy} onPress={() => run('library')} /> : null}
              {!isDesktop() ? <Button icon="camera" title="Take photo" busy={busy} onPress={() => run('camera')} /> : null}
              <Button kind={isDesktop() ? 'primary' : 'secondary'} icon="file-image" title={isDesktop() ? 'Import image or PDF' : 'From Files'} busy={busy} onPress={() => run('file')} />
              <Button kind="ghost" icon="grid" title="Blank grid" busy={busy} onPress={() => run('blank')} />
            </Row>
          </View>
        }
      />
    );
  }
  const fd = d as FloorData;
  switch (mode) {
    case 'survey':
      return <SurveyMode d={fd} />;
    case 'heatmap':
      return <HeatmapMode d={fd} />;
    case 'aps':
      return <ApMode d={fd} />;
    case 'scale':
      return <ScaleMode d={fd} />;
    case 'georef':
      return <GeorefMode d={fd} />;
    case 'walls':
      return <WallsMode d={fd} />;
    case 'plan':
      return <PlanMode d={fd} />;
  }
}
