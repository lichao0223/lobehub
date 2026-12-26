import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';

import { densityTokens } from '@/styles/density.stylex';

export const skillHubItemStyles = stylex.create({
  labels: {
    display: 'inline-flex',
    overflow: 'hidden',
    flex: 'none',
    gap: 4,
    maxWidth: '60%',
  },
  meta: {
    display: 'flex',
    overflow: 'hidden',
    alignItems: 'center',
    rowGap: 4,
    columnGap: 10,
    fontSize: 12,
    lineHeight: '16px',
    color: cssVar.colorTextTertiary,
    whiteSpace: 'nowrap',
  },
  metaItem: {
    display: 'inline-flex',
    flex: 'none',
    alignItems: 'center',
    gap: 4,
  },
  // The title is a real button, so it resets the UA button chrome: the shared
  // row `title` class only carries font and colour.
  title: {
    cursor: 'pointer',

    overflow: 'hidden',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    padding: 0,
    borderStyle: 'none',
    borderWidth: 0,

    fontFamily: 'inherit',
    fontSize: densityTokens['--lobe-density-font-size'],
    fontWeight: 500,
    lineHeight: 'inherit',
    color: {
      'default': cssVar.colorText,
      ':hover': cssVar.colorPrimary,
    },
    textAlign: 'start',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',

    backgroundColor: 'transparent',
  },
});

/** Below `responsive.sm` the detail stacks: files above, SKILL.md below. */
const NARROW = '@media (width <= 575.98px)';

export const skillHubDetailStyles = stylex.create({
  body: {
    display: 'flex',
    overflow: 'hidden',
    flex: '1',
    flexDirection: { default: 'row', [NARROW]: 'column' },
    minHeight: 0,
  },
  divider: {
    flexShrink: 0,
    width: { default: 1, [NARROW]: '100%' },
    height: { default: 'auto', [NARROW]: 1 },
    backgroundColor: cssVar.colorBorderSecondary,
  },
  file: {
    display: 'flex',
    overflow: 'hidden',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
    fontSize: 12,
    color: cssVar.colorTextSecondary,
  },
  fileName: {
    overflow: 'hidden',
    flex: '1',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  fileSize: {
    flex: 'none',
    fontSize: 11,
    color: cssVar.colorTextQuaternary,
  },
  left: {
    display: 'flex',
    overflowY: 'auto',
    flexShrink: 0,
    flexDirection: 'column',
    gap: 6,

    width: { default: 240, [NARROW]: '100%' },
    maxHeight: { [NARROW]: 140 },
    padding: 12,
  },
  meta: {
    flex: 'none',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: cssVar.colorBorderSecondary,
  },
  name: {
    overflow: 'hidden',

    fontSize: 16,
    fontWeight: 600,
    lineHeight: '22px',
    color: cssVar.colorText,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  right: {
    containerType: 'size',
    overflow: 'auto',
    flex: '1',
    minWidth: 0,
    paddingInline: 8,
  },
  summary: {
    overflow: 'hidden',

    fontSize: 12,
    lineHeight: '16px',
    color: cssVar.colorTextSecondary,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
});
