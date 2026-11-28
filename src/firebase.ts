import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer
} from 'firebase/firestore';
import firebaseAppletConfig from '../firebase-applet-config.json';

const configAny = firebaseAppletConfig as Record<string, string>;
const apiKey = import.meta.env.VITE_FIREBASE_API_KEY || configAny.apiKey || '';

if (!apiKey) {
  console.error('Missing VITE_FIREBASE_API_KEY environment variable for Firebase initialization.');
}

const firebaseConfig = {
  projectId: configAny.projectId,
  appId: configAny.appId,
  apiKey,
  authDomain: configAny.authDomain,
  firestoreDatabaseId: configAny.firestoreDatabaseId,
  storageBucket: configAny.storageBucket,
  messagingSenderId: configAny.messagingSenderId,
  measurementId: configAny.measurementId || '',
};

const app = initializeApp(firebaseConfig);
const dbId = firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
  ? firebaseConfig.firestoreDatabaseId
  : undefined;

// Initialize Firestore with IndexedDB Multi-Tab Persistent Local Cache for offline speed and cloud read minimization
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager()
  })
}, dbId);

export const auth = getAuth(app);

// Connectivity testing requirement from Firebase Integration Skill:
async function testConnection() {
  try {
    // Tests connection to server
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error: any) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn("Please check your Firebase configuration; client appears to be offline.", error);
    }
  }
}
testConnection();

// Error Handling Infrastructure from Firebase Integration Skill:
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
