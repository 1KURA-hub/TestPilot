import { theme, type ThemeConfig } from 'antd';

export type ThemeMode = 'dark' | 'light';
export type AccentTone = 'indigo' | 'sea' | 'petrol' | 'graphite';

const SHARED_FONT = {
  fontFamily:
    "-apple-system, BlinkMacSystemFont, 'Helvetica Neue', 'PingFang SC', 'Microsoft YaHei', sans-serif",
  fontFamilyCode: "'SFMono-Regular', Menlo, Consolas, monospace",
  borderRadius: 7,
  borderRadiusLG: 10,
};

const DARK_PRIMARY_BY_TONE: Record<AccentTone, { action: string; hover: string; active: string }> = {
  indigo: { action: '#6366f1', hover: '#818cf8', active: '#4f46e5' },
  sea: { action: '#096cb6', hover: '#4faef1', active: '#075896' },
  petrol: { action: '#00747b', hover: '#3cc4cc', active: '#005d63' },
  graphite: { action: '#52637b', hover: '#acb9c9', active: '#425165' },
};

const LIGHT_PRIMARY_BY_TONE: Record<AccentTone, { action: string; hover: string; active: string }> = {
  indigo: { action: '#4f46e5', hover: '#4338ca', active: '#3730a3' },
  sea: { action: '#0868ae', hover: '#075e9f', active: '#064f85' },
  petrol: { action: '#00747b', hover: '#00676f', active: '#00565c' },
  graphite: { action: '#354354', hover: '#263444', active: '#1b2633' },
};

export function getAitpTheme(mode: ThemeMode, tone: AccentTone = 'indigo'): ThemeConfig {
  const isLight = mode === 'light';
  const primary = isLight ? LIGHT_PRIMARY_BY_TONE[tone] : DARK_PRIMARY_BY_TONE[tone];

  if (isLight) {
    return {
      algorithm: theme.defaultAlgorithm,
      token: {
        ...SHARED_FONT,
        colorPrimary: primary.action,
        colorPrimaryHover: primary.hover,
        colorPrimaryActive: primary.active,
        colorTextLightSolid: '#ffffff',
        colorInfo: '#1b6ca3',
        colorSuccess: '#087960',
        colorWarning: '#9c5c08',
        colorError: '#ae3925',
        // 由深色状态色推导出的浅底偏灰，改用与 global.css 一致的浅底
        colorInfoBg: '#eef0fb',
        colorInfoBorder: '#cfd6ee',
        colorSuccessBg: '#e8f8f2',
        colorSuccessBorder: '#b9e0d2',
        colorWarningBg: '#fff5df',
        colorWarningBorder: '#ecd5a6',
        colorErrorBg: '#fff2ed',
        colorErrorBorder: '#efc9bf',
        colorBgBase: '#ffffff',
        colorBgContainer: '#ffffff',
        colorBgElevated: '#ffffff',
        colorBgLayout: '#ffffff',
        colorBorder: '#d8dbe3',
        colorBorderSecondary: '#e7e8ed',
        colorText: '#171923',
        colorTextSecondary: '#505665',
        colorTextTertiary: '#64748b',
        colorTextPlaceholder: '#64748b',
      },
      components: {
        Layout: {
          bodyBg: '#ffffff',
          siderBg: '#f7f8fa',
          lightSiderBg: '#f7f8fa',
          headerBg: '#ffffff',
        },
        Card: {
          colorBgContainer: '#ffffff',
          colorBorderSecondary: '#e7e8ed',
          paddingLG: 20,
        },
        Table: {
          colorBgContainer: 'transparent',
          headerBg: '#f6f7fa',
          headerColor: '#64748b',
          rowHoverBg: '#f3f4f8',
          borderColor: '#e7e8ed',
        },
        Button: {
          borderRadius: 7,
          primaryShadow: 'none',
          defaultShadow: 'none',
          defaultBg: '#ffffff',
          defaultBorderColor: '#d8dbe3',
          defaultColor: '#171923',
        },
        Switch: {
          colorPrimary: primary.action,
          colorPrimaryHover: primary.hover,
          colorTextQuaternary: '#a7abba',
        },
        Drawer: { colorBgElevated: '#ffffff' },
        Modal: { contentBg: '#ffffff', headerBg: '#ffffff' },
        Input: {
          borderRadius: 7,
          colorBgContainer: '#ffffff',
          activeBorderColor: primary.action,
        },
        Select: {
          borderRadius: 7,
          colorBgContainer: '#ffffff',
        },
        Segmented: {
          trackBg: '#f6f7fa',
          itemSelectedBg: '#ffffff',
          itemSelectedColor: '#171923',
        },
        Tag: { borderRadiusSM: 6 },
      },
    };
  }

  return {
    algorithm: theme.darkAlgorithm,
    token: {
      ...SHARED_FONT,
      colorPrimary: primary.action,
      colorPrimaryHover: primary.hover,
      colorPrimaryActive: primary.active,
      colorTextLightSolid: '#ffffff',
      colorInfo: '#85bfef',
      colorSuccess: '#51d9b4',
      colorWarning: '#f4b663',
      colorError: '#ff8d88',
      colorBgBase: '#0d0f16',
      colorBgContainer: '#11141d',
      colorBgElevated: '#191c27',
      colorBgLayout: '#0d0f16',
      colorBorder: '#373c4b',
      colorBorderSecondary: '#262b39',
      colorText: '#f2f4fa',
      colorTextSecondary: '#b0b5c5',
      colorTextTertiary: '#8991a6',
      colorTextPlaceholder: '#8991a6',
    },
    components: {
      Layout: {
        bodyBg: '#0d0f16',
        siderBg: '#11141d',
        headerBg: '#11141d',
      },
      Card: {
        colorBgContainer: '#11141d',
        colorBorderSecondary: '#262b39',
        paddingLG: 20,
      },
      Table: {
        colorBgContainer: 'transparent',
        headerBg: '#141722',
        headerColor: '#8991a6',
        rowHoverBg: '#1b1f2d',
        borderColor: '#262b39',
      },
      Button: {
        borderRadius: 7,
        primaryShadow: 'none',
        defaultShadow: 'none',
        defaultBg: '#0d0f16',
        defaultBorderColor: '#373c4b',
        defaultColor: '#f2f4fa',
      },
      Switch: {
        colorPrimary: primary.action,
        colorPrimaryHover: primary.hover,
        colorTextQuaternary: '#585d6b',
      },
      Drawer: { colorBgElevated: '#0d0f16' },
      Modal: { contentBg: '#0d0f16', headerBg: '#0d0f16' },
      Input: {
        borderRadius: 7,
        colorBgContainer: '#0d0f16',
        activeBorderColor: primary.hover,
      },
      Select: {
        borderRadius: 7,
        colorBgContainer: '#0d0f16',
      },
      Segmented: {
        trackBg: '#141722',
        itemSelectedBg: '#191c27',
        itemSelectedColor: '#f2f4fa',
      },
      // 深色算法会压暗主色，选中项的文字反而比未选中的更难看清，改用较亮的一档
      Tabs: {
        itemSelectedColor: primary.hover,
        itemActiveColor: primary.hover,
        inkBarColor: primary.hover,
      },
      Radio: { colorPrimary: primary.hover },
      Tag: { borderRadiusSM: 6 },
    },
  };
}

export const aitpDarkTheme: ThemeConfig = getAitpTheme('dark', 'indigo');
export const aitpLightTheme: ThemeConfig = getAitpTheme('light', 'indigo');
