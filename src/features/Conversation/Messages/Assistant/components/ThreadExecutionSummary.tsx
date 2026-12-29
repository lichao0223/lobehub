import { type ThreadItem, ThreadStatus } from '@lobechat/types';
import { Accordion, Text } from '@lobehub/ui';
import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useClientPollingSWR } from '@/libs/swr';
import { aiAgentService } from '@/services/aiAgent';
import { useChatStore } from '@/store/chat';
import { threadSelectors } from '@/store/chat/selectors';

import { contextSelectors, useConversationStore } from '../../../store';
import DirectMentionProgress, { DirectMentionStatus } from './DirectMentionProgress';

export const shouldRecoverMention = (
  thread: Pick<ThreadItem, 'status' | 'metadata'> | undefined,
  missingReply: boolean,
) =>
  missingReply &&
  thread?.status === ThreadStatus.Processing &&
  !!thread.metadata?.operationId &&
  !thread.metadata.sourceToolCallId;

// Only mounted after a reload or lost subscription. Observe the delegated
// operation without dispatching it again or owning its cancellation.
const RecoverMention = ({ thread, messageId }: { thread: ThreadItem; messageId: string }) => {
  const agentId = useConversationStore(contextSelectors.agentId);
  const { id: threadId, topicId } = thread;
  useClientPollingSWR(
    ['directMentionRecovery', threadId, thread.metadata?.operationId],
    () => aiAgentService.getSubAgentTaskStatus({ threadId }),
    {
      refreshInterval: (data) => (!data || data.status === 'processing' ? 5000 : 0),
      onSuccess: (data) => {
        if (data.status === 'processing') return;
        const store = useChatStore.getState();
        void store.refreshThreads(topicId);
        void store.refreshMessages({ agentId, topicId });
      },
    },
  );
  return (
    <>
      <DirectMentionStatus
        startedAt={
          thread.metadata?.startedAt
            ? Date.parse(thread.metadata.startedAt)
            : Number(thread.createdAt)
        }
      />
      <DirectMentionProgress agentId={thread.agentId!} messageId={messageId} threadId={threadId} />
    </>
  );
};

interface ThreadExecutionSummaryProps {
  messageId: string;
  missingReply: boolean;
}

export const getThreadExecutionStepCount = (toolCalls?: number): number =>
  Math.max(1, (toolCalls ?? 0) + 1);

/**
 * Persistent content-level affordance for a projected Agent reply.
 * Reuses the same borderless Accordion chrome as AssistantGroup's ProcessFold,
 * but opening this projection navigates to the associated Isolation Thread.
 */
const ThreadExecutionSummary = memo<ThreadExecutionSummaryProps>(({ messageId, missingReply }) => {
  const { t } = useTranslation('chat');
  const thread = useChatStore(threadSelectors.getIsolationThreadBySourceMsgId(messageId));
  const openThreadInPortal = useChatStore((s) => s.openThreadInPortal);

  const handleValueChange = useCallback(
    (_value: string[]) => {
      if (!thread) return;
      openThreadInPortal(thread.id, messageId);
    },
    [messageId, openThreadInPortal, thread],
  );

  if (!thread) return null;
  if (thread.agentId && shouldRecoverMention(thread, missingReply))
    return <RecoverMention messageId={messageId} thread={thread} />;

  const label = t('turnProcess.viewFullRecordWithSteps', {
    count: getThreadExecutionStepCount(thread.metadata?.totalToolCalls),
  });

  return (
    <Accordion
      indicatorPlacement="inline"
      styles={{ trigger: { paddingBlock: 4, paddingInline: 4 } }}
      value={[]}
      variant={'borderless'}
      items={[
        {
          key: 'execution-record',
          title: (
            <Text style={{ whiteSpace: 'nowrap' }} type={'secondary'}>
              {label}
            </Text>
          ),
        },
      ]}
      onValueChange={handleValueChange}
    />
  );
});

ThreadExecutionSummary.displayName = 'ThreadExecutionSummary';

export default ThreadExecutionSummary;
