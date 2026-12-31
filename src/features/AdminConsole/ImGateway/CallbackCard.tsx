'use client';

import { ICON_SIZE } from '@lobechat/const/iconSize';
import type { AdminConsoleImGatewayCallbackStatus } from '@lobechat/types';
import { IM_CALLBACK_MAX_RETRIES, IM_CALLBACK_VERSION } from '@lobechat/types';
import { Button, Flexbox, Icon, Input, Tag, toast } from '@lobehub/ui';
import { cssVar } from '@lobehub/ui/stylex/cssVar.stylex';
import { ChevronRight, CircleAlert, CircleCheck } from 'lucide-react';
import { type CSSProperties, Fragment, memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { adminConsoleService } from '@/services/adminConsole';
import { sx } from '@/styles/sx';

import FieldRow from '../ModelService/FieldRow';
import {
  callbackDeliveryView,
  describeCallbackForm,
  formatDeliveryTime,
  formatNextAttempt,
  isCallbackKeyId,
  toCallbackDraft,
  type CallbackDraft,
  type CallbackIssue,
} from './callback';
import { styles } from './style';

/** The event JSON fields, in the order the protocol serializes them. */
const FORMAT_FIELDS = [
  'eventId',
  'occurredAt',
  'status',
  'externalUserId',
  'agentId',
  'topicId',
  'operationId',
  'clientMessageId',
  'userMessageId',
  'assistantMessageId',
] as const;

type StatusPart = string | { nowrap: boolean; text: string };

const monoInput: CSSProperties = { fontFamily: cssVar.fontFamilyCode, width: '100%' };
const invalidInput: CSSProperties = {
  borderColor: cssVar.colorError,
  boxShadow: `0 0 0 2px ${cssVar.colorErrorBorder}`,
};

interface CallbackCardProps {
  onSaved: (next: AdminConsoleImGatewayCallbackStatus) => void;
  status: AdminConsoleImGatewayCallbackStatus;
}

const CallbackCard = memo<CallbackCardProps>(({ status, onSaved }) => {
  const { t } = useTranslation('adminConsole');

  const [draft, setDraft] = useState<CallbackDraft>(() => toCallbackDraft(status));
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  // A saved status coming back in resets the form (the draft was only ever an edit of it).
  const [source, setSource] = useState(status);
  if (source !== status) {
    setSource(status);
    setDraft(toCallbackDraft(status));
    setAttempted(false);
  }

  const patch = useCallback((next: Partial<CallbackDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }));
  }, []);

  const form = describeCallbackForm(draft, status, attempted);
  const delivery = callbackDeliveryView(status.lastDelivery);
  // The fixed headers are built at delivery time from the SAVED key id.
  const keyId = isCallbackKeyId(draft.keyId) ? draft.keyId.trim() : null;

  const issueText = (issue?: CallbackIssue) => {
    switch (issue?.kind) {
      case 'keyId': {
        return t('imGateway.callback.error.keyId');
      }
      case 'secretBytes': {
        return t('imGateway.callback.error.secretBytes', { bytes: issue.bytes });
      }
      case 'secretChars': {
        return t('imGateway.callback.error.secretChars');
      }
      case 'secretRequired': {
        return t('imGateway.callback.error.secretRequired');
      }
      case 'url': {
        return t('imGateway.callback.error.url');
      }
      default: {
        return undefined;
      }
    }
  };

  const save = async () => {
    if (!form.valid) {
      setAttempted(true);
      return;
    }

    setSaving(true);
    try {
      const next = await adminConsoleService.saveImGatewayCallback({
        keyId: draft.keyId.trim(),
        secret: draft.secret.trim() || undefined,
        url: draft.url.trim(),
      });
      onSaved(next);
      toast.success(t('imGateway.callback.saved'));
    } catch {
      toast.error(t('imGateway.callback.error.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const httpLine = (httpStatus: number | null, errorCode?: string | null) =>
    [httpStatus === null ? undefined : `HTTP ${httpStatus}`, errorCode ?? undefined]
      .filter(Boolean)
      .join(' ');

  const renderDelivery = () => {
    if (delivery.kind === 'none') {
      return <span {...sx(styles.statusMuted)}>{t('imGateway.callback.delivery.none')}</span>;
    }

    let parts: (StatusPart | undefined)[];
    if (delivery.kind === 'ok') {
      const at = formatDeliveryTime(delivery.at);
      parts = [
        t('imGateway.callback.delivery.ok'),
        httpLine(delivery.httpStatus),
        delivery.duplicate === null ? undefined : `duplicate=${delivery.duplicate}`,
        delivery.durationMs === null ? undefined : `${delivery.durationMs}ms`,
        at ? { nowrap: true, text: at } : undefined,
      ];
    } else if (delivery.kind === 'retrying') {
      const retry =
        delivery.attempt === 0
          ? t('imGateway.callback.delivery.queued')
          : delivery.nextAttemptAt
            ? t('imGateway.callback.delivery.retryNext', {
                attempt: delivery.attempt,
                max: IM_CALLBACK_MAX_RETRIES,
                time: formatNextAttempt(delivery.nextAttemptAt),
              })
            : t('imGateway.callback.delivery.retry', {
                attempt: delivery.attempt,
                max: IM_CALLBACK_MAX_RETRIES,
              });
      parts = [
        t('imGateway.callback.delivery.failed'),
        httpLine(delivery.httpStatus, delivery.errorCode),
        { nowrap: true, text: retry },
      ];
    } else {
      const at = formatDeliveryTime(delivery.at);
      parts = [
        t('imGateway.callback.delivery.failed'),
        httpLine(delivery.httpStatus, delivery.errorCode),
        t('imGateway.callback.delivery.autoStopped'),
        at ? { nowrap: true, text: at } : undefined,
      ];
    }

    const ok = delivery.kind === 'ok';
    const shown = parts.filter((part): part is StatusPart => Boolean(part));

    return (
      <span {...sx(ok ? styles.statusOk : styles.statusFail)}>
        <Icon
          icon={ok ? CircleCheck : CircleAlert}
          size={ICON_SIZE.sm}
          style={{ marginInlineEnd: 6, verticalAlign: '-1px' }}
        />
        {shown.map((part, index) => (
          <Fragment key={index}>
            {index > 0 ? ' · ' : ''}
            {typeof part === 'string' ? part : <span {...sx(styles.statusPart)}>{part.text}</span>}
          </Fragment>
        ))}
      </span>
    );
  };

  return (
    <section aria-label={t('imGateway.callback.title')} {...sx(styles.card)}>
      <div {...sx(styles.cardHeader)}>
        <div {...sx(styles.cardHeaderText)}>
          <span {...sx(styles.cardTitle)}>{t('imGateway.callback.title')}</span>
          <span {...sx(styles.cardDesc)}>{t('imGateway.callback.desc')}</span>
        </div>
        <Tag color={status.configured ? 'success' : undefined} size={'small'}>
          {t(
            status.configured
              ? 'imGateway.callback.status.enabled'
              : 'imGateway.callback.status.unconfigured',
          )}
        </Tag>
      </div>

      <div>
        {delivery.kind === 'stopped' ? (
          <div {...sx(styles.notice)} role={'alert'}>
            <Icon icon={CircleAlert} size={ICON_SIZE.sm} />
            <span>{t('imGateway.callback.delivery.stoppedNotice')}</span>
          </div>
        ) : null}

        <FieldRow
          wide
          description={t('imGateway.callback.url.hint')}
          label={t('imGateway.callback.url.label')}
        >
          <Flexbox gap={4} width={'100%'}>
            <Input
              aria-invalid={form.issues.url ? true : undefined}
              placeholder={t('imGateway.callback.url.placeholder')}
              style={form.issues.url ? { ...monoInput, ...invalidInput } : monoInput}
              value={draft.url}
              onChange={(event) => patch({ url: event.target.value })}
            />
            {form.issues.url ? (
              <span {...sx(styles.errorText)}>{issueText(form.issues.url)}</span>
            ) : null}
          </Flexbox>
        </FieldRow>

        <FieldRow
          description={t('imGateway.callback.keyId.hint')}
          label={t('imGateway.callback.keyId.label')}
        >
          <Flexbox gap={4} width={'100%'}>
            <Input
              aria-invalid={form.issues.keyId ? true : undefined}
              placeholder={t('imGateway.callback.keyId.placeholder')}
              style={form.issues.keyId ? { ...monoInput, ...invalidInput } : monoInput}
              value={draft.keyId}
              onChange={(event) => patch({ keyId: event.target.value })}
            />
            {form.issues.keyId ? (
              <span {...sx(styles.errorText)}>{issueText(form.issues.keyId)}</span>
            ) : null}
          </Flexbox>
        </FieldRow>

        <FieldRow
          description={t('imGateway.callback.secret.hint')}
          label={t('imGateway.callback.secret.label')}
        >
          <Flexbox gap={4} width={'100%'}>
            {form.editingSecret ? (
              <Input
                autoComplete={'off'}
                aria-invalid={form.issues.secret ? true : undefined}
                placeholder={t('imGateway.callback.secret.placeholder')}
                style={form.issues.secret ? { ...monoInput, ...invalidInput } : monoInput}
                value={draft.secret}
                onChange={(event) => patch({ secret: event.target.value })}
              />
            ) : (
              <div {...sx(styles.maskedInput)}>
                <code {...sx(styles.maskedValue)}>{status.maskedSecret}</code>
                <Button
                  size={'small'}
                  type={'text'}
                  onClick={() => patch({ secret: '', secretEditing: true })}
                >
                  {t('imGateway.callback.secret.change')}
                </Button>
              </div>
            )}
            {form.issues.secret ? (
              <span {...sx(styles.errorText)}>{issueText(form.issues.secret)}</span>
            ) : null}
          </Flexbox>
        </FieldRow>

        <FieldRow
          wide
          description={t('imGateway.callback.headers.hint')}
          label={t('imGateway.callback.headers.label')}
        >
          <dl {...sx(styles.headers)}>
            <div {...sx(styles.headerRow)}>
              <dt {...sx(styles.headerTerm)}>
                <code {...sx(styles.headerCode)}>Content-Type</code>
              </dt>
              <dd {...sx(styles.headerValue)}>application/json; charset=utf-8</dd>
            </div>
            <div {...sx(styles.headerRow)}>
              <dt {...sx(styles.headerTerm)}>
                <code {...sx(styles.headerCode)}>VERSION</code>
              </dt>
              <dd {...sx(styles.headerValue)}>{IM_CALLBACK_VERSION}</dd>
            </div>
            <div {...sx(styles.headerRow)}>
              <dt {...sx(styles.headerTerm)}>
                <code {...sx(styles.headerCode)}>X-Hub-Key-Id</code>
              </dt>
              <dd {...sx(styles.headerValue)}>
                {keyId ?? t('imGateway.callback.headers.keyIdEmpty')}
              </dd>
            </div>
            <div {...sx(styles.headerRow)}>
              <dt {...sx(styles.headerTerm)}>
                <code {...sx(styles.headerCode)}>X-Hub-Timestamp</code>
              </dt>
              <dd {...sx(styles.headerValue)}>{t('imGateway.callback.headers.timestamp')}</dd>
            </div>
            <div {...sx(styles.headerRow)}>
              <dt {...sx(styles.headerTerm)}>
                <code {...sx(styles.headerCode)}>X-Hub-Signature</code>
              </dt>
              <dd {...sx(styles.headerValue)}>{t('imGateway.callback.headers.signature')}</dd>
            </div>
          </dl>
        </FieldRow>

        <FieldRow
          last
          description={t('imGateway.callback.delivery.hint')}
          label={t('imGateway.callback.delivery.label')}
        >
          {renderDelivery()}
        </FieldRow>
      </div>

      <Flexbox horizontal justify={'flex-end'}>
        <Button
          disabled={!form.dirty}
          loading={saving}
          type={'primary'}
          onClick={() => {
            void save();
          }}
        >
          {t('imGateway.callback.action.save')}
        </Button>
      </Flexbox>

      <div {...sx(styles.disclosure)}>
        <button
          aria-expanded={formatOpen}
          type={'button'}
          {...sx(styles.disclosureToggle)}
          onClick={() => setFormatOpen((open) => !open)}
        >
          <Icon
            icon={ChevronRight}
            size={ICON_SIZE.sm}
            style={{
              transform: formatOpen ? 'rotate(90deg)' : undefined,
              transition: 'transform 0.15s',
            }}
          />
          <span {...sx(styles.disclosureTitle)}>{t('imGateway.callback.format.title')}</span>
          <span {...sx(styles.disclosureMeta)}>{t('imGateway.callback.format.hint')}</span>
        </button>
        {formatOpen ? (
          <div {...sx(styles.formatBody)}>
            <dl {...sx(styles.headers)}>
              {FORMAT_FIELDS.map((field) => (
                <div key={field} {...sx(styles.headerRow)}>
                  <dt {...sx(styles.headerTerm)}>
                    <code {...sx(styles.headerCode)}>{field}</code>
                  </dt>
                  <dd {...sx(styles.headerValue)}>{t(`imGateway.callback.format.${field}`)}</dd>
                </div>
              ))}
            </dl>
            <span {...sx(styles.disclosureMeta)}>{t('imGateway.callback.format.note')}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
});

CallbackCard.displayName = 'AdminImGatewayCallbackCard';

export default CallbackCard;
