import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import * as stylex from '@stylexjs/stylex';

/**
 * Shared column template:
 * device | ownerships | scope | presence | last seen | chevron.
 *
 * Platform lives inside the device cell: one machine can have members that
 * disagree about it, so it reads as part of the machine rather than a column of
 * its own. The template is shared by the header, group rows and member rows so
 * expanding a group keeps the columns aligned.
 */
export const DEVICE_LIST_COLUMNS =
  'minmax(240px, 2.2fr) minmax(220px, 1.7fr) 112px 72px 96px 144px 44px';

export const styles = stylex.create({
  deviceCell: {
    alignItems: 'center',
    columnGap: 10,
    display: 'flex',
    minWidth: 0,
  },
  deviceIcon: {
    alignItems: 'center',
    color: cssVar.colorTextSecondary,
    display: 'flex',
    flex: 'none',
    justifyContent: 'center',
  },
  deviceText: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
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
  ownerCell: {
    alignItems: 'center',
    columnGap: 10,
    display: 'flex',
    minWidth: 0,
  },
  /** One ownership entry inside the grouped owner cell. */
  ownership: {
    alignItems: 'center',
    columnGap: 8,
    display: 'flex',
    minWidth: 0,
  },
  ownershipList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    minWidth: 0,
  },
  moreOwnerships: {
    alignSelf: 'flex-start',
    color: cssVar.colorTextTertiary,
    cursor: 'help',
    fontSize: 12,
  },
  memberRow: {
    alignItems: 'center',
    backgroundColor: {
      'default': cssVar.colorFillQuaternary,
      ':hover': cssVar.colorFillTertiary,
    },
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    columnGap: 12,
    cursor: 'pointer',
    display: 'grid',
    outlineColor: cssVar.colorPrimaryBorder,
    outlineStyle: { 'default': 'none', ':focus-visible': 'solid' },
    outlineWidth: { 'default': 0, ':focus-visible': 2 },
    paddingInline: 12,
    position: 'relative',
    transitionDuration: '0.15s',
    transitionProperty: 'background-color',
  },
  memberDeviceCell: {
    alignItems: 'center',
    columnGap: 10,
    display: 'flex',
    minWidth: 0,
    paddingInlineStart: 30,
  },
  memberOpenButton: {
    alignItems: 'center',
    appearance: 'none',
    backgroundColor: 'transparent',
    borderStyle: 'none',
    borderWidth: 0,
    color: 'inherit',
    columnGap: 10,
    cursor: 'pointer',
    display: 'flex',
    minWidth: 0,
    outlineColor: cssVar.colorPrimaryBorder,
    outlineStyle: { 'default': 'none', ':focus-visible': 'solid' },
    outlineWidth: { 'default': 0, ':focus-visible': 2 },
    padding: 0,
    textAlign: 'start',
    width: '100%',
  },
  memberAction: {
    justifySelf: 'center',
    position: 'relative',
    zIndex: 1,
  },
  memberCount: {
    color: cssVar.colorTextTertiary,
    fontSize: 12,
  },
  chevron: {
    // Center the 16px box in the 44px column: a stretched grid item rotates
    // around the column center, which slides the glyph sideways when open.
    justifySelf: 'center',
    transitionDuration: '0.15s',
    transitionProperty: 'transform',
  },
  chevronOpen: {
    transform: 'rotate(90deg)',
  },
  ownerText: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
  },
  presence: {
    alignItems: 'center',
    columnGap: 6,
    display: 'flex',
    minWidth: 0,
  },
  /** Dot is decorative: the label next to it carries the state in text. */
  presenceDot: {
    borderRadius: '50%',
    flex: 'none',
    height: 8,
    width: 8,
  },
  dotOffline: {
    backgroundColor: cssVar.colorTextQuaternary,
  },
  dotOnline: {
    backgroundColor: cssVar.colorSuccess,
  },
  /** Neutral, NOT the offline grey: "we could not ask" must not read as "gone". */
  dotUnknown: {
    backgroundColor: cssVar.colorTextTertiary,
  },
  presenceLabel: {
    fontSize: 13,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  presenceUnknown: {
    alignItems: 'center',
    columnGap: 6,
    cursor: 'help',
    display: 'flex',
    minWidth: 0,
  },
  row: {
    alignItems: 'center',
    backgroundColor: {
      'default': 'transparent',
      ':hover': cssVar.colorFillQuaternary,
    },
    borderBottomColor: cssVar.colorBorderSecondary,
    borderBottomStyle: 'solid',
    borderBottomWidth: 1,
    columnGap: 12,
    cursor: 'pointer',
    display: 'grid',
    outlineColor: cssVar.colorPrimaryBorder,
    outlineStyle: { 'default': 'none', ':focus-visible': 'solid' },
    outlineWidth: { 'default': 0, ':focus-visible': 2 },
    paddingInline: 12,
    transitionDuration: '0.15s',
    transitionProperty: 'background-color',
  },
  statsRow: {
    alignItems: 'center',
    columnGap: 24,
    display: 'flex',
    flexWrap: 'wrap',
    rowGap: 12,
  },
  statsValue: {
    fontSize: 20,
    fontWeight: 600,
    lineHeight: 1.2,
  },
  statsItem: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    minWidth: 72,
  },
  statsLabel: {
    color: cssVar.colorTextTertiary,
    fontSize: 12,
  },
});
