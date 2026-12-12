export { resolveChatConfig, type ChatConfig, type ChatConfigOverrides } from './config.js';
export {
  ChatProviderError,
  ConversationNotFoundError,
  type ChatProviderFailureReason,
} from './errors.js';
export {
  buildCitationExcerpt,
  buildGroundedChatPrompt,
  DEFAULT_INSUFFICIENT_EVIDENCE_ANSWER,
  GROUNDED_CHAT_SYSTEM_PROMPT,
  parseAndValidateChatModelOutput,
  type GroundedPromptBuildResult,
  type ValidatedGroundedAnswer,
} from './prompt.js';
export {
  OpenAIChatModelProvider,
  OpenAIQueryEmbeddingProvider,
  type ChatCompletionInput,
  type ChatCompletionResult,
  type ChatHistoryTurn,
  type ChatModelProvider,
  type OpenAIChatModelProviderOptions,
  type OpenAIQueryEmbeddingProviderOptions,
  type QueryEmbeddingProvider,
} from './provider.js';
export {
  ChatService,
  createPostgresChatScopeLookup,
  type ChatServiceDependencies,
} from './service.js';
export {
  InMemoryConversationStore,
  PostgresConversationStore,
  type AppendMessageExchangeInput,
  type AppendMessageExchangeResult,
  type ConversationStore,
  type CreateConversationInput,
  type UpdateConversationSelectionInput,
} from './store.js';
