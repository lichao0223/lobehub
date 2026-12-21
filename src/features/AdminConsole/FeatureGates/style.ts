import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';

import { densityTokens } from '@/styles/density.stylex';

/** feature (name / hidden entries / code) | status tag | excluded users | switch */
export const FEATURE_GATES_COLUMNS = 'minmax(280px, 3fr) 96px minmax(110px, 1fr) 64px';

export const styles = stylex.create({
  card: {
    backgroundColor: cssVar.colorBgContainer,
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: densityTokens['--lobe-density-radius'],
    borderStyle: 'solid',
    borderWidth: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: densityTokens['--lobe-density-content-gap'],
    padding: densityTokens['--lobe-density-card-padding'],
  },
  cardHeader: {
    alignItems: 'flex-start',
    display: 'flex',
    flexWrap: 'wrap',
    gap: 16,
    justifyContent: 'space-between',
  },
  cardHeaderText: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    minWidth: 0,
  },
  cardTitle: {
    color: cssVar.colorText,
    fontSize: densityTokens['--lobe-density-page-title-font-size'],
    fontWeight: 600,
    lineHeight: 1.5,
  },
  cardDesc: {
    color: cssVar.colorTextSecondary,
    fontSize: 12,
    lineHeight: 1.6,
  },
  row: {
    alignItems: 'center',
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    columnGap: 12,
    display: 'grid',
    minHeight: densityTokens['--lobe-density-list-row-height'],
    paddingBlock: 8,
    paddingInline: 12,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  headerRow: {
    alignItems: 'center',
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    color: cssVar.colorTextTertiary,
    columnGap: 12,
    display: 'grid',
    fontSize: 12,
    fontWeight: 500,
    paddingBlockEnd: 8,
    paddingInline: 12,
  },
  gateCell: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    minWidth: 0,
  },
  gateDesc: {
    color: cssVar.colorTextTertiary,
    fontSize: 12,
    lineHeight: 1.6,
  },
  gateCode: {
    color: cssVar.colorTextTertiary,
    fontFamily: cssVar.fontFamilyCode,
    fontSize: 12,
  },
  confirmList: {
    margin: 0,
    paddingInlineStart: 18,
  },
  rules: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  rule: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  ruleTitle: {
    color: cssVar.colorText,
    fontSize: 13,
    fontWeight: 500,
    lineHeight: 1.5,
  },
  drawerContent: {
    display: 'flex',
    flex: '1',
    flexDirection: 'column',
    gap: 12,
    minHeight: 0,
  },
  candidateList: {
    display: 'flex',
    flex: '1',
    flexDirection: 'column',
    gap: 2,
    minHeight: 0,
    overflowY: 'auto',
    overscrollBehavior: 'contain',
  },
  candidateRow: {
    alignItems: 'center',
    backgroundColor: {
      'default': 'transparent',
      ':hover': cssVar.colorFillTertiary,
    },
    borderRadius: densityTokens['--lobe-density-radius'],
    columnGap: 10,
    cursor: 'pointer',
    display: 'flex',
    minHeight: densityTokens['--lobe-density-list-row-height'],
    paddingBlock: 6,
    paddingInline: 8,
  },
  candidateText: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
  },
});
