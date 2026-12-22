import Constants from 'expo-constants';

export type Edition = 'local' | 'libre' | 'pro';
const configured = Constants.expoConfig?.extra?.edition;
export const edition: Edition = configured === 'libre' || configured === 'local' ? configured : 'pro';
export const editionName = { pro: 'Pro', local: 'Local', libre: 'Libre' }[edition];
export const managedOrigin = 'https://rencash.nico-salas2205.workers.dev';
export const proContact = 'https://wa.me/573138467773?text=' +
  encodeURIComponent('Hola, quiero contratar Rencash Pro para mi negocio.');
