'use client';

import { formatScheduleTime, WEEKDAY_I18N_KEYS } from '@lobechat/utils/cron';
import { Button, Empty, Flexbox, Tag, Text } from '@lobehub/ui';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { sx } from '@/styles/sx';

import { styles } from './style';
import { parseSimpleCron, type TaskTemplateDraft } from './utils';

/**
 * The list column only words the two shapes an admin actually writes: a time
 * every day, or a time on one weekday. Hour steps and weekday lists keep the
 * raw pattern so the column never claims a schedule the row does not have.
 */
const ScheduleCell = memo<{ cronPattern: string }>(({ cronPattern }) => {
  const { t } = useTranslation('common');
  const { t: tSetting } = useTranslation('setting');

  const parsed = parseSimpleCron(cronPattern);
  if (!parsed) return <span {...sx(styles.mono)}>{cronPattern}</span>;

  const time = formatScheduleTime(parsed.hour, parsed.minute);
  if (!parsed.weekdays) {
    return <Text fontSize={13}>{t('taskTemplate.schedule.daily', { time })}</Text>;
  }
  if (parsed.weekdays.length === 1) {
    return (
      <Text fontSize={13}>
        {t('taskTemplate.schedule.weekly', {
          time,
          weekday: tSetting(`agentCronJobs.weekday.${WEEKDAY_I18N_KEYS[parsed.weekdays[0]]}`),
        })}
      </Text>
    );
  }

  return <span {...sx(styles.mono)}>{cronPattern}</span>;
});

interface TemplateRowProps {
  enabled: boolean;
  index: number;
  item: TaskTemplateDraft;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
}

const TemplateRow = memo<TemplateRowProps>(({ enabled, index, item, onEdit, onRemove }) => {
  const { t } = useTranslation('adminConsole');
  const { t: tOnboarding } = useTranslation('onboarding');

  return (
    <div {...sx(styles.row)}>
      <div {...sx(styles.cell)}>
        <span {...sx(styles.rowText)}>{item.title}</span>
        <span {...sx(styles.rowText, styles.meta)}>{item.description}</span>
      </div>

      <Tag size={'small'}>{t(`taskTemplates.category.${item.category}`)}</Tag>

      <div {...sx(styles.chips)}>
        {item.interests.length === 0 ? (
          <span {...sx(styles.meta)}>{t('taskTemplates.list.allInterests')}</span>
        ) : (
          item.interests.slice(0, 2).map((interest) => (
            <Tag key={interest} size={'small'}>
              {tOnboarding(`interests.area.${interest}`)}
            </Tag>
          ))
        )}
        {item.interests.length > 2 && (
          <span {...sx(styles.meta)}>+{item.interests.length - 2}</span>
        )}
      </div>

      <ScheduleCell cronPattern={item.cronPattern} />

      <Tag color={enabled ? 'success' : undefined} size={'small'}>
        {t(enabled ? 'taskTemplates.list.inUse' : 'taskTemplates.list.fallback')}
      </Tag>

      <Flexbox horizontal gap={4}>
        <Button size={'small'} type={'text'} onClick={() => onEdit(index)}>
          {t('taskTemplates.list.edit')}
        </Button>
        <Button danger size={'small'} type={'text'} onClick={() => onRemove(index)}>
          {t('taskTemplates.list.remove')}
        </Button>
      </Flexbox>
    </div>
  );
});

interface TemplateListProps {
  /** Whether the set is used at all; a row only shows its effective state. */
  enabled: boolean;
  items: TaskTemplateDraft[];
  onAdd: () => void;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
}

const TemplateList = ({ enabled, items, onAdd, onEdit, onRemove }: TemplateListProps) => {
  const { t } = useTranslation('adminConsole');

  return (
    <div {...sx(styles.card)}>
      <div {...sx(styles.cardHeader)}>
        <div {...sx(styles.cardHeaderText)}>
          <span {...sx(styles.cardTitle)}>{t('taskTemplates.list.title')}</span>
          <span {...sx(styles.cardDesc)}>
            {t('taskTemplates.list.desc', { count: items.length })}
          </span>
        </div>
        <Button size={'small'} onClick={onAdd}>
          {t('taskTemplates.list.add')}
        </Button>
      </div>

      <div {...sx(styles.headerRow)}>
        <span>{t('taskTemplates.list.column.template')}</span>
        <span>{t('taskTemplates.list.column.category')}</span>
        <span>{t('taskTemplates.list.column.interests')}</span>
        <span>{t('taskTemplates.list.column.schedule')}</span>
        <span>{t('taskTemplates.list.column.status')}</span>
        <span>{t('taskTemplates.list.column.actions')}</span>
      </div>

      {items.length === 0 ? (
        <div {...sx(styles.empty)}>
          <Empty
            description={t('taskTemplates.list.empty')}
            title={t('taskTemplates.list.emptyTitle')}
          />
        </div>
      ) : (
        items.map((item, index) => (
          <TemplateRow
            enabled={enabled}
            index={index}
            item={item}
            key={item.id ?? `new-${index}`}
            onEdit={onEdit}
            onRemove={onRemove}
          />
        ))
      )}

      <span {...sx(styles.note)}>{t('taskTemplates.list.hint')}</span>
    </div>
  );
};

export default TemplateList;
