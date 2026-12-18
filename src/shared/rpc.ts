import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { parseAccountCommand, parseRef, parseSessionAccount, parseSessionId, parseAccountPoolStatus, parseWriteResult } from './accounts.ts'
import { parseConnectionProbeInput, parseGoModelCatalog, parseProbeEndpointResult } from './models.ts'
import { parseSessionUsageId, parseSessionUsageReport } from './session-usage.ts'
import { parseGoUsage } from './usage.ts'

// Typert validates arguments with schema.parse and unary results with decode.
function strictCodec<T>(name: string, parse: (value: unknown) => T) {
  return { mode: 'strict' as const, typeSymbol: 'dsh-openkodo#' + name, schema: { parse }, create: () => ({ parse }), decode: parse }
}

const catalogCodec = strictCodec('GoModelCatalog', parseGoModelCatalog)
const probeInputCodec = strictCodec('ConnectionProbeInput', parseConnectionProbeInput)
const probeResultCodec = strictCodec('ProbeEndpointResult', parseProbeEndpointResult)

const modelsRemote: TypertRemoteContribution = {
  package: 'dsh-openkodo',
  descriptors: [{ id: 'dsh-openkodo#openKodoModels/read', service: 'openKodoModels',
    namespace: 'openKodoModels', method: 'read', invocation: { kind: 'direct' }, parameters: [], result: catalogCodec },
  { id: 'dsh-openkodo#openKodoModels/probe', service: 'openKodoModels',
    namespace: 'openKodoModels', method: 'probe', invocation: { kind: 'direct' },
    parameters: [{ name: 'input', wire: 'input', source: 'json', codec: probeInputCodec }], result: probeResultCodec }],
}

const usageCodec = strictCodec('GoUsage', parseGoUsage)
const refCodec = strictCodec('AccountRef', parseRef)

export const usageRemote: TypertRemoteContribution = {
  package: 'dsh-openkodo',
  descriptors: [{
    id: 'dsh-openkodo#openKodoUsage/read',
    service: 'openKodoUsage', namespace: 'openKodoUsage', method: 'read',
    invocation: { kind: 'direct' }, parameters: [],
    result: usageCodec,
  }, {
    id: 'dsh-openkodo#openKodoUsage/readAccount',
    service: 'openKodoUsage', namespace: 'openKodoUsage', method: 'readAccount',
    invocation: { kind: 'direct' }, parameters: [{ name: 'ref', wire: 'ref', source: 'json', codec: refCodec }],
    result: usageCodec,
  }],
}

const sessionIdCodec = strictCodec('SessionId', parseSessionId)
export const sessionAccountCodec = strictCodec('SessionAccount', parseSessionAccount)
const sessionParameter = { name: 'sessionId', wire: 'sessionId', source: 'json' as const, codec: sessionIdCodec }

const commandCodec = strictCodec('AccountCommand', parseAccountCommand)
const resultCodec = strictCodec('AccountCommandResult', parseWriteResult)
const accountPoolCodec = strictCodec('AccountPoolStatus', parseAccountPoolStatus)

const accountsRemote: TypertRemoteContribution = {
  package: 'dsh-openkodo', descriptors: [{ id: 'dsh-openkodo#openKodoAccounts/execute',
    service: 'openKodoAccounts', namespace: 'openKodoAccounts', method: 'execute', invocation: { kind: 'direct' },
    parameters: [{ name: 'command', wire: 'command', source: 'json', codec: commandCodec }], result: resultCodec }, {
    id: 'dsh-openkodo#openKodoAccounts/readPool',
    service: 'openKodoAccounts', namespace: 'openKodoAccounts', method: 'readPool', invocation: { kind: 'direct' },
    parameters: [], result: accountPoolCodec,
  }, {
    id: 'dsh-openkodo#openKodoAccounts/readSession',
    service: 'openKodoAccounts', namespace: 'openKodoAccounts', method: 'readSession', invocation: { kind: 'direct' },
    parameters: [sessionParameter], result: sessionAccountCodec,
  }, {
    id: 'dsh-openkodo#openKodoAccounts/followSession',
    service: 'openKodoAccounts', namespace: 'openKodoAccounts', method: 'followSession', mode: 'stream',
    invocation: { kind: 'direct' }, parameters: [sessionParameter], cancellation: { parameter: 'signal' }, result: sessionAccountCodec,
  }, {
    id: 'dsh-openkodo#openKodoAccounts/selectSession',
    service: 'openKodoAccounts', namespace: 'openKodoAccounts', method: 'selectSession', invocation: { kind: 'direct' },
    parameters: [sessionParameter, { name: 'ref', wire: 'ref', source: 'json', codec: refCodec }], result: sessionAccountCodec,
  }],
}

export const sessionUsageRemote: TypertRemoteContribution = {
  package: 'dsh-openkodo',
  descriptors: [{
    id: 'dsh-openkodo#openKodoSessionUsage/read',
    service: 'openKodoSessionUsage',
    namespace: 'openKodoSessionUsage',
    method: 'read',
    invocation: { kind: 'direct' },
    parameters: [{ ...sessionParameter, codec: strictCodec('SessionUsageId', parseSessionUsageId) }],
    result: strictCodec('SessionUsageReport', parseSessionUsageReport),
  }, {
    id: 'dsh-openkodo#openKodoSessionUsage/changes',
    service: 'openKodoSessionUsage', namespace: 'openKodoSessionUsage', method: 'changes', mode: 'stream',
    invocation: { kind: 'direct' }, cancellation: { parameter: 'signal' },
    parameters: [{ ...sessionParameter, codec: strictCodec('SessionUsageId', parseSessionUsageId) }],
    result: strictCodec('SessionUsageId', parseSessionUsageId),
  }],
}

export const goRemote: TypertRemoteContribution = {
  package: 'dsh-openkodo',
  descriptors: [...usageRemote.descriptors, ...modelsRemote.descriptors, ...accountsRemote.descriptors,
    ...sessionUsageRemote.descriptors],
}
