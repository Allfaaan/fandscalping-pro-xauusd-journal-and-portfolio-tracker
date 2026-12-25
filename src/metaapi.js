import { MetaApi } from 'metaapi.cloud-sdk';

let api;
const connections = new Map();

export function getMetaApi() {
  if (!process.env.METAAPI_TOKEN) throw new Error('METAAPI_TOKEN belum diatur di environment backend.');
  if (!api) api = new MetaApi(process.env.METAAPI_TOKEN);
  return api;
}

export async function createDraftAccount({ name, server }) {
  const client = getMetaApi();
  // Draft account: user memasukkan kredensial pada halaman konfigurasi MetaApi,
  // bukan pada formulir Fandscalping. Gunakan investor/read-only password.
  const account = await client.metatraderAccountApi.createAccount({
    name,
    type: 'cloud',
    platform: 'mt5',
    server,
    application: 'Fandscalping Pro Edition',
    magic: 0,
    quoteStreamingIntervalInSeconds: 2.5,
    reliability: 'regular'
  });
  const configurationLink = await account.createConfigurationLink();
  return { account, configurationLink };
}

export async function readAccountDeals(metaapiAccountId) {
  const client = getMetaApi();
  const account = await client.metatraderAccountApi.getAccount(metaapiAccountId);
  if (account.state !== 'DEPLOYED') await account.deploy();
  if (account.connectionStatus !== 'CONNECTED') await account.waitConnected();

  let connection = connections.get(metaapiAccountId);
  if (!connection) {
    connection = account.getStreamingConnection();
    await connection.connect();
    await connection.waitSynchronized();
    connections.set(metaapiAccountId, connection);
  } else if (!connection.terminalState?.connected) {
    await connection.connect();
    await connection.waitSynchronized();
  }

  const storage = connection.historyStorage;
  if (!storage?.dealSynchronizationFinished) {
    await connection.waitSynchronized();
  }
  const deals = storage?.deals || [];
  const accountInfo = connection.terminalState?.accountInformation || null;
  return { deals, accountInfo, connected: !!connection.terminalState?.connected };
}
