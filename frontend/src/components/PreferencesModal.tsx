import { Modal, Radio, Switch } from 'antd';
import { usePreferences } from '../contexts/PreferencesContext';
import type { AccentTone } from '../contexts/ThemeContext';

const TONE_OPTIONS: Array<{ key: AccentTone; label: string; cssVar: string }> = [
  { key: 'indigo', label: '靛蓝（默认）', cssVar: 'var(--indigo)' },
  { key: 'sea', label: '海蓝', cssVar: 'var(--sea)' },
  { key: 'petrol', label: '深青', cssVar: 'var(--petrol)' },
  { key: 'graphite', label: '石墨灰', cssVar: 'var(--graphite)' },
];

/** 偏好设置：只影响当前浏览器，只读访客也可使用。 */
export function PreferencesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { accentTone, setAccentTone, showTechDetails, setShowTechDetails } = usePreferences();
  return (
    <Modal title="偏好设置" open={open} footer={null} width={460} onCancel={onClose}>
      <div style={{ display: 'grid', gap: 22, paddingTop: 6 }}>
        <div role="radiogroup" aria-labelledby="pref-tone">
          <div id="pref-tone" style={{ marginBottom: 10, color: 'var(--text-primary)' }}>
            重点色
          </div>
          <Radio.Group
            value={accentTone}
            onChange={(event) => setAccentTone(event.target.value as AccentTone)}
            style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}
          >
            {TONE_OPTIONS.map((item) => (
              <Radio key={item.key} value={item.key}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span
                    aria-hidden="true"
                    style={{ width: 12, height: 12, borderRadius: '50%', background: item.cssVar }}
                  />
                  {item.label}
                </span>
              </Radio>
            ))}
          </Radio.Group>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
          <div>
            <div id="pref-tech" style={{ color: 'var(--text-primary)' }}>
              显示技术细节
            </div>
            <div style={{ marginTop: 4, fontSize: 12.5, color: 'var(--text-secondary)' }}>
              打开后，页面中的「技术信息」默认展开。
            </div>
          </div>
          <Switch
            aria-labelledby="pref-tech"
            checked={showTechDetails}
            onChange={setShowTechDetails}
          />
        </div>
      </div>
    </Modal>
  );
}
