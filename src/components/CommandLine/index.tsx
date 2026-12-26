'use client';

import { CopyButton } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import type { StyleXStyles } from '@stylexjs/stylex';
import * as stylex from '@stylexjs/stylex';
import { memo } from 'react';

const styles = stylex.create({
  codeBlock: {
    display: 'flex',
    flex: 'none',
    gap: '12px',
    alignItems: 'center',
    minWidth: '0',
    paddingBlock: '12px',
    paddingInline: '16px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: cssVar.colorBorderSecondary,
    borderRadius: cssVar.borderRadius,
    backgroundColor: cssVar.colorFillQuaternary,
    backgroundImage: 'none',
  },
  command: {
    overflow: 'hidden',
    flex: '1',
    minWidth: '0',
    fontFamily: cssVar.fontFamilyCode,
    fontSize: cssVar.fontSizeSM,
    color: cssVar.colorText,
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  commandWrap: {
    overflowWrap: 'anywhere',
    textOverflow: 'clip',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
});

interface CommandLineProps {
  command: string;
  /**
   * Wraps a long command instead of truncating it, so the whole line can be
   * checked and typed by hand. Short commands still render on one line.
   */
  wrap?: boolean;
  /** Restyles the block, e.g. to fill its container. */
  xstyle?: StyleXStyles;
}

const CommandLine = memo<CommandLineProps>(({ command, wrap, xstyle }) => (
  <div {...stylex.props(styles.codeBlock, xstyle)}>
    <code {...stylex.props(styles.command, wrap && styles.commandWrap)}>{command}</code>
    <CopyButton content={command} size={'small'} />
  </div>
));

CommandLine.displayName = 'CommandLine';

export default CommandLine;
