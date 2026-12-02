'use client';

import {
  Avatar,
  Button,
  confirmModal,
  Flexbox,
  Icon,
  Markdown,
  Select,
  Tag,
  Text,
} from '@lobehub/ui';
import * as stylex from '@stylexjs/stylex';
import {
  CheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  RefreshCwIcon,
} from 'lucide-react';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import AsyncError from '@/components/AsyncError';
import { ArticleSkeleton } from '@/components/Skeleton';
import { useToolStore } from '@/store/tool';
import { agentSkillsSelectors } from '@/store/tool/selectors';

import { skillHubDetailStyles as styles } from './style';
import { useSkillHubDetail } from './useSkillHubDetail';
import { useSkillHubInstall } from './useSkillHubInstall';

const formatFileSize = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

/** The installer stores the skill under this identifier; see `skillHubIdentifier`. */
const skillHubIdentifier = (slug: string) => `skillhub.${slug}`;

interface SkillHubDetailProps {
  /** Registry site, used for the "View on SkillHub" link and nothing else. */
  siteUrl?: string;
  slug: string;
}

const SkillHubDetail = memo<SkillHubDetailProps>(({ siteUrl, slug }) => {
  const { t } = useTranslation('setting');
  // `undefined` means "latest", which is what a freshly opened panel shows.
  const [version, setVersion] = useState<string>();
  const { data, error, isLoading, retry } = useSkillHubDetail(slug, version);
  const installed = useToolStore(agentSkillsSelectors.isAgentSkill(skillHubIdentifier(slug)));
  const { install, installing } = useSkillHubInstall(slug);

  if (error) {
    return (
      <AsyncError description={t('skillStore.skillHub.loadFailed')} error={error} onRetry={retry} />
    );
  }

  if (!data || isLoading) {
    return <ArticleSkeleton rows={10} style={{ padding: 16 }} />;
  }

  const siteHref = siteUrl
    ? `${siteUrl.replace(/\/+$/, '')}/${encodeURIComponent(data.slug)}`
    : undefined;
  const isSwitching = Boolean(version) && data.selectedVersion !== version;
  const currentVersion = version ?? data.selectedVersion;

  const installCurrent = () => void install({ version: data.selectedVersion });

  const overwriteCurrent = () =>
    confirmModal({
      cancelText: t('skillStore.skillHub.overwrite.cancel'),
      content: t('skillStore.skillHub.overwrite.desc', { name: data.displayName }),
      okText: t('skillStore.skillHub.overwrite.confirm'),
      onOk: () => install({ overwrite: true, version: data.selectedVersion }),
      title: t('skillStore.skillHub.overwrite.title'),
    });

  const actions = (
    <Flexbox horizontal align={'center'} gap={8}>
      {siteHref && (
        <Button
          href={siteHref}
          icon={ExternalLinkIcon}
          rel={'noreferrer'}
          size={'small'}
          target={'_blank'}
          variant={'text'}
        >
          {t('skillStore.skillHub.viewOnSite')}
        </Button>
      )}
      <Select
        loading={isSwitching}
        options={data.versions.map((item) => ({ label: item.version, value: item.version }))}
        size={'small'}
        style={{ width: 120 }}
        value={currentVersion}
        onChange={(value) => setVersion(value as string)}
      />
      {installed ? (
        <>
          <Button disabled icon={CheckIcon} size={'small'} variant={'secondary'}>
            {t('skillStore.skillHub.installed')}
          </Button>
          <Button
            icon={RefreshCwIcon}
            loading={installing}
            size={'small'}
            variant={'outline'}
            onClick={overwriteCurrent}
          >
            {t('skillStore.skillHub.overwrite.action')}
          </Button>
        </>
      ) : (
        <Button
          icon={DownloadIcon}
          loading={installing}
          size={'small'}
          variant={'primary'}
          onClick={installCurrent}
        >
          {installing ? t('skillStore.skillHub.installing') : t('skillStore.skillHub.install')}
        </Button>
      )}
    </Flexbox>
  );

  return (
    <Flexbox height={'100%'} style={{ overflow: 'hidden' }}>
      <div {...stylex.props(styles.meta)}>
        <Flexbox horizontal align={'flex-start'} gap={12}>
          <Avatar avatar={data.displayName} shape={'square'} size={40} style={{ flex: 'none' }} />
          <Flexbox flex={1} style={{ minWidth: 0 }}>
            <div {...stylex.props(styles.name)}>{data.displayName}</div>
            {data.summary && <div {...stylex.props(styles.summary)}>{data.summary}</div>}
          </Flexbox>
          {actions}
        </Flexbox>
        <Flexbox
          horizontal
          align={'center'}
          gap={10}
          style={{ marginBlockStart: 10 }}
          wrap={'wrap'}
        >
          {data.owner && (
            <Text fontSize={12} type={'secondary'}>
              {t('skillStore.skillHub.byOwner', { name: data.owner.displayName })}
            </Text>
          )}
          <Text fontSize={12} type={'secondary'}>
            <Icon icon={DownloadIcon} size={12} /> {data.stats.downloads}
          </Text>
          <Text fontSize={12} type={'secondary'}>
            {t('skillStore.skillHub.fileCount', { count: data.files.length })}
          </Text>
          {data.labels.map((label) => (
            <Tag key={label} size={'small'} variant={'borderless'}>
              {label}
            </Tag>
          ))}
        </Flexbox>
      </div>
      <div {...stylex.props(styles.body)}>
        <div {...stylex.props(styles.left)}>
          <Text fontSize={12} type={'secondary'} weight={500}>
            {t('skillStore.skillHub.files')}
          </Text>
          {data.files.map((file) => (
            <div {...stylex.props(styles.file)} key={file.path}>
              <Icon icon={FileTextIcon} size={14} />
              <span {...stylex.props(styles.fileName)} title={file.path}>
                {file.path}
              </span>
              <span {...stylex.props(styles.fileSize)}>{formatFileSize(file.size)}</span>
            </div>
          ))}
        </div>
        <div {...stylex.props(styles.divider)} />
        <div {...stylex.props(styles.right)}>
          {isSwitching ? (
            <ArticleSkeleton rows={10} style={{ padding: 16 }} />
          ) : (
            <Markdown variant={'chat'}>{data.skillMd}</Markdown>
          )}
        </div>
      </div>
    </Flexbox>
  );
});

SkillHubDetail.displayName = 'SkillHubDetail';

export default SkillHubDetail;
