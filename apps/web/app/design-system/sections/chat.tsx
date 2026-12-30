"use client"

import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"

import {
  ChatComposer,
  ChatComposerReadOnly,
  type ComposerValues,
} from "@/features/chat/components/chat-composer"
import {
  ChatPageSkeleton,
  ConversationSkeleton,
} from "@/features/chat/components/chat-skeleton"
import { ConversationHeader } from "@/features/chat/components/conversation-header"
import { ConversationList } from "@/features/chat/components/conversation-list"
import { Transcript } from "@/features/chat/components/transcript"
import {
  CHAT_VIEWER_ID,
  chatLimitFixture,
  chatPeopleFixture,
  completedReplyFixture,
  conversationFixture,
  conversationFixtures,
  failedReplyFixture,
  failedToolReplyFixture,
  finishedToolStreamFixture,
  lostStreamFixture,
  queuedReplyFixture,
  reconnectingStreamFixture,
  runningToolStreamFixture,
  stoppedReplyFixture,
  streamingFixture,
  streamingReplyFixture,
  teammateConversationFixture,
  teammateMessageFixture,
  untitledConversationFixture,
  userMessageFixture,
} from "@/features/chat/fixtures"
import { MODEL_REFUSED } from "@/features/ai/generations"

import { GallerySection, Specimen, SpecimenGrid } from "../gallery-kit"
import { landed, noop, panelFailure, refused } from "../samples"

/** A message part-way written, on the default model. */
const DRAFT: ComposerValues = {
  content: "Which projects are still active?",
  model: DEFAULT_MODEL_BINDING,
}

const EMPTY_DRAFT: ComposerValues = {
  content: "",
  model: DEFAULT_MODEL_BINDING,
}

/** No write in flight and nothing refused: the header at rest. */
const AT_REST = { status: "idle", titleError: null, failure: null } as const
const NOT_DELETING = { pending: false, failure: null } as const

/**
 * `/chat` and `/chat/:conversationId` (scope 11): the composer in each of
 * its states, the conversations in each of theirs, a conversation's header
 * with its two dialogs, and the transcript at rest, while a reply is being
 * written, and after one failed or was stopped — each from the product's own
 * components fed with fixtures.
 */
export function ChatSection() {
  return (
    <GallerySection
      id="chat"
      title="Chat"
      description="A message, a model and Send, for a member and up; below, the workspace's conversations with the most recently active first. Inside one, each message carries its author, the reply arrives word by word with the tools it used on one line each, and Stop takes Send's place until it settles."
    >
      <Specimen
        title="The composer"
        note="/chat, for a member: the plan's monthly allowance beside Send"
      >
        <ChatComposer
          values={DRAFT}
          status="idle"
          monthlyLimit={100}
          onChange={noop}
          onSubmit={noop}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen title="Sending" note="The message on its way">
          <ChatComposer
            values={DRAFT}
            status="sending"
            monthlyLimit={100}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="While a reply is written"
          note="Stop in Send's place; the next message can be drafted"
        >
          <ChatComposer
            values={EMPTY_DRAFT}
            status="replying"
            onChange={noop}
            onSubmit={noop}
            onStop={noop}
          />
        </Specimen>
        <Specimen
          title="Stopping"
          note="Stop pressed, the reply not yet settled"
        >
          <ChatComposer
            values={EMPTY_DRAFT}
            status="stopping"
            onChange={noop}
            onSubmit={noop}
            onStop={noop}
          />
        </Specimen>
        <Specimen
          title="The model being changed"
          note="/chat/:conversationId: the picker waits for the save"
        >
          <ChatComposer
            values={{ ...DRAFT, model: "openai:gpt-6.2-sol" }}
            status="idle"
            savingModel
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="A message it refuses"
          note="Under the field, in the API's schema's words"
        >
          <ChatComposer
            values={EMPTY_DRAFT}
            status="idle"
            serverErrors={{ content: "Write a message." }}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="A model it refuses"
          note="A tab older than the model list: under the picker"
        >
          <ChatComposer
            values={DRAFT}
            status="idle"
            serverErrors={{ model: MODEL_REFUSED }}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="A request that was refused"
          note="409 invalid_state_transition, in the API's own sentence"
        >
          <ChatComposer
            values={DRAFT}
            status="idle"
            failure="A reply is still being written. Stop it or wait, then send another message."
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="The month's allowance used"
          note="403 plan_limit_reached, on Free"
        >
          <ChatComposer
            values={DRAFT}
            status="idle"
            planLimit={chatLimitFixture}
            monthlyLimit={100}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="A model this deployment cannot run"
          note="409 provider_unavailable"
        >
          <ChatComposer
            values={{ ...DRAFT, model: "openai:gpt-6.2-sol" }}
            status="idle"
            unavailableModel="GPT-6.2 Sol"
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="For a viewer" note="In the composer's place">
          <ChatComposerReadOnly />
        </Specimen>
      </SpecimenGrid>

      <Specimen
        title="The conversations"
        note="Most recently active first: who started each, its model, and older ones below"
      >
        <ConversationList
          conversations={conversationFixtures}
          status="ready"
          people={chatPeopleFixture}
          viewerId={CHAT_VIEWER_ID}
          canChat
          hasMore
          onRetry={noop}
          onLoadMore={noop}
          onCompose={noop}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen
          title="Older conversations loading"
          note="The ones shown stand while the next page lands"
        >
          <ConversationList
            conversations={conversationFixtures.slice(0, 2)}
            status="ready"
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            hasMore
            loadingMore
            onRetry={noop}
            onLoadMore={noop}
            onCompose={noop}
          />
        </Specimen>
        <Specimen
          title="Older conversations did not load"
          note="Said above the button, which becomes Try again"
        >
          <ConversationList
            conversations={conversationFixtures.slice(0, 2)}
            status="ready"
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            hasMore
            moreFailure="We could not reach Acme. Check your connection and try again."
            onRetry={noop}
            onLoadMore={noop}
            onCompose={noop}
          />
        </Specimen>
        <Specimen title="Nothing yet" note="For a member, under the composer">
          <ConversationList
            conversations={[]}
            status="empty"
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onLoadMore={noop}
            onCompose={noop}
          />
        </Specimen>
        <Specimen title="Nothing yet, for a viewer" note="No composer above it">
          <ConversationList
            conversations={[]}
            status="empty"
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat={false}
            onRetry={noop}
            onLoadMore={noop}
            onCompose={noop}
          />
        </Specimen>
        <Specimen
          title="The list did not load"
          note="The composer above it still works"
        >
          <ConversationList
            conversations={[]}
            status="failed"
            failure={panelFailure}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onLoadMore={noop}
            onCompose={noop}
          />
        </Specimen>
        <Specimen title="Loading" note="/chat's loading.tsx">
          <ChatPageSkeleton />
        </Specimen>
      </SpecimenGrid>

      <Specimen
        title="A conversation's header"
        note="/chat/:conversationId, for a member: Rename, and the delete behind the conversation's name"
      >
        <ConversationHeader
          conversation={conversationFixture}
          people={chatPeopleFixture}
          viewerId={CHAT_VIEWER_ID}
          canChat
          rename={AT_REST}
          remove={NOT_DELETING}
          onRename={landed}
          onDelete={landed}
          onDismiss={noop}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen
          title="A teammate's, with a long title"
          note="The title wraps; nothing is cut"
        >
          <ConversationHeader
            conversation={teammateConversationFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            rename={AT_REST}
            remove={NOT_DELETING}
            onRename={landed}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="Before its first message"
          note="No title yet: the delete asks for New conversation"
        >
          <ConversationHeader
            conversation={untitledConversationFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            rename={AT_REST}
            remove={NOT_DELETING}
            onRename={landed}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen title="For a viewer" note="Neither action">
          <ConversationHeader
            conversation={conversationFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat={false}
            rename={AT_REST}
            remove={NOT_DELETING}
            onRename={landed}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen title="A title being saved" note="Open Rename: Saving…">
          <ConversationHeader
            conversation={conversationFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            rename={{ status: "saving", titleError: null, failure: null }}
            remove={NOT_DELETING}
            onRename={landed}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="A title it refuses"
          note="Open Rename and save: under the field, the dialog stays open"
        >
          <ConversationHeader
            conversation={conversationFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            rename={{
              status: "idle",
              titleError: "Keep the title under 120 characters.",
              failure: null,
            }}
            remove={NOT_DELETING}
            onRename={refused}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="A rename that failed"
          note="Open Rename and save: above the buttons"
        >
          <ConversationHeader
            conversation={conversationFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            rename={{
              status: "idle",
              titleError: null,
              failure:
                "We could not reach Acme. Check your connection and try again.",
            }}
            remove={NOT_DELETING}
            onRename={refused}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="A delete it refuses"
          note="Open Delete: DangerConfirm keeps the API's sentence"
        >
          <ConversationHeader
            conversation={conversationFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            rename={AT_REST}
            remove={{
              pending: false,
              failure:
                "A reply is still being written. Stop it or wait, then delete the conversation.",
            }}
            onRename={landed}
            onDelete={refused}
            onDismiss={noop}
          />
        </Specimen>
      </SpecimenGrid>

      <Specimen
        title="The transcript"
        note="Each message with its author; a finished reply with the tool it used, on one line that opens"
      >
        <Transcript
          messages={[
            userMessageFixture,
            completedReplyFixture,
            teammateMessageFixture,
          ]}
          people={chatPeopleFixture}
          viewerId={CHAT_VIEWER_ID}
          canChat
          onRetry={noop}
          onReconnect={noop}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen
          title="Waiting for the reply"
          note="Queued: nothing written yet"
        >
          <Transcript
            messages={[userMessageFixture, queuedReplyFixture]}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="A reply being written"
          note="What the stream has delivered, with a caret after the last word"
        >
          <Transcript
            messages={[userMessageFixture, streamingReplyFixture]}
            stream={streamingFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen title="A tool at work" note="Its row says Working…">
          <Transcript
            messages={[userMessageFixture, streamingReplyFixture]}
            stream={runningToolStreamFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="A tool finished, the answer to come"
          note="Its result on the row, Writing… under it"
        >
          <Transcript
            messages={[userMessageFixture, streamingReplyFixture]}
            stream={finishedToolStreamFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="A tool that failed"
          note="The row says so; the reply goes on without it"
        >
          <Transcript
            messages={[userMessageFixture, failedToolReplyFixture]}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="The connection dropped"
          note="Said quietly while the page picks the reply up again"
        >
          <Transcript
            messages={[userMessageFixture, streamingReplyFixture]}
            stream={reconnectingStreamFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="The connection lost"
          note="After a few tries: what arrived stays, with Reconnect"
        >
          <Transcript
            messages={[userMessageFixture, streamingReplyFixture]}
            stream={lostStreamFixture}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="A reply that was stopped"
          note="What it had written stays; Try again for a member"
        >
          <Transcript
            messages={[userMessageFixture, stoppedReplyFixture]}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="A reply that failed"
          note="Why, in the reply's own place, with Try again"
        >
          <Transcript
            messages={[userMessageFixture, failedReplyFixture]}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen title="Trying again" note="The request on its way">
          <Transcript
            messages={[userMessageFixture, failedReplyFixture]}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat
            retrying
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen
          title="A failed reply, for a viewer"
          note="The reason, and no Try again"
        >
          <Transcript
            messages={[userMessageFixture, failedReplyFixture]}
            people={chatPeopleFixture}
            viewerId={CHAT_VIEWER_ID}
            canChat={false}
            onRetry={noop}
            onReconnect={noop}
          />
        </Specimen>
        <Specimen title="Loading" note="/chat/:conversationId's loading.tsx">
          <ConversationSkeleton />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}
