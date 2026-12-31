const AUTH_KEY = "cxr8-demo-auth-v1";
const DEMO_AUTH_SALT = "cxr8-local-demo-v1";
const DEMO_EMAIL_HASH = "6769e16f53585fc597d43108da0afd3b1040f3a364ef57fa595954cae2ee8669";
const DEMO_PASSWORD_HASH = "5c386595c91c2c1755a95e9ea8f6fc4e1daf4c192cdf7fedff0f6d86229584a3";

const FIREBASE_SDK_BASE = "https://www.gstatic.com/firebasejs/11.6.0";

let firebaseAuthModule = null;
let firebaseAuthInstance = null;
let currentUser = null;

export function isFirebaseConfigured() {
  const cfg = globalThis.CXR8_FIREBASE_CONFIG;
  return Boolean(cfg && typeof cfg === "object" && cfg.apiKey && cfg.authDomain && cfg.projectId);
}

function sha256Fallback(text) {
  const bytes = new TextEncoder().encode(text);
  const K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ];
  let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  const w = new Uint32Array(64);
  const ror = (n, x) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = ror(7, w[j-15]) ^ ror(18, w[j-15]) ^ (w[j-15] >>> 3);
      const s1 = ror(17, w[j-2]) ^ ror(19, w[j-2]) ^ (w[j-2] >>> 10);
      w[j] = (w[j-16] + s0 + w[j-7] + s1) >>> 0;
    }
    let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
    for (let j = 0; j < 64; j++) {
      const S1 = ror(6, e) ^ ror(11, e) ^ ror(25, e);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[j] + w[j]) >>> 0;
      const S0 = ror(2, a) ^ ror(13, a) ^ ror(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h=g; g=f; f=e; e=(d + t1) >>> 0; d=c; c=b; b=a; a=(t1 + t2) >>> 0;
    }
    h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
    h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
  }
  return [h0,h1,h2,h3,h4,h5,h6,h7].map((x) => x.toString(16).padStart(8, "0")).join("");
}

async function sha256Hex(value) {
  if (globalThis.crypto?.subtle?.digest) {
    const bytes = new TextEncoder().encode(value);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return sha256Fallback(value);
}

function mapFirebaseError(error) {
  const code = error?.code || "";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return "Those sign-in details did not match an active account.";
  }
  if (code === "auth/invalid-email") return "Enter a valid email address.";
  if (code === "auth/email-already-in-use") return "An account with this email already exists.";
  if (code === "auth/weak-password") return "Choose a stronger password (at least 6 characters).";
  if (code === "auth/too-many-requests") return "Too many attempts. Wait a moment and try again.";
  if (code === "auth/network-request-failed") return "Network error connecting to Firebase Auth. Check your connection.";
  return error?.message || "Authentication failed. Please try again.";
}

export async function initAuth(onAuthChange) {
  if (!isFirebaseConfigured()) {
    try {
      currentUser = sessionStorage.getItem(AUTH_KEY) === "true" ? { email: "Demo clinician", isDemo: true } : null;
    } catch {
      currentUser = null;
    }
    onAuthChange?.(currentUser);
    return currentUser;
  }

  const [{ initializeApp, getApps }, authMod] = await Promise.all([
    import(`${FIREBASE_SDK_BASE}/firebase-app.js`),
    import(`${FIREBASE_SDK_BASE}/firebase-auth.js`),
  ]);
  firebaseAuthModule = authMod;
  const app = getApps().length ? getApps()[0] : initializeApp(globalThis.CXR8_FIREBASE_CONFIG);
  firebaseAuthInstance = authMod.getAuth(app);

  return new Promise((resolve) => {
    let first = true;
    authMod.onAuthStateChanged(firebaseAuthInstance, (user) => {
      currentUser = user ? { uid: user.uid, email: user.email || "Signed-in user", isDemo: false } : null;
      onAuthChange?.(currentUser);
      if (first) {
        first = false;
        resolve(currentUser);
      }
    });
  });
}

export function isAuthenticated() {
  if (isFirebaseConfigured()) return Boolean(currentUser);
  try {
    return Boolean(currentUser) || sessionStorage.getItem(AUTH_KEY) === "true";
  } catch {
    return Boolean(currentUser);
  }
}

export function getCurrentUser() {
  return currentUser;
}

export async function signIn(email, password) {
  const normalizedEmail = String(email || "").trim();
  if (!normalizedEmail || !password) {
    throw new Error("Enter both your email and password.");
  }
  if (!isFirebaseConfigured()) {
    const [emailHash, passwordHash] = await Promise.all([
      sha256Hex(`${DEMO_AUTH_SALT}:${normalizedEmail.toLowerCase()}`),
      sha256Hex(`${DEMO_AUTH_SALT}:${password}`),
    ]);
    if (emailHash !== DEMO_EMAIL_HASH || passwordHash !== DEMO_PASSWORD_HASH) {
      throw new Error("Those details didn't match the demo account.");
    }
    try {
      sessionStorage.setItem(AUTH_KEY, "true");
    } catch {
      throw new Error("This browser blocked sign-in storage. Allow session storage and try again.");
    }
    currentUser = { email: normalizedEmail.toLowerCase(), isDemo: true };
    return currentUser;
  }

  try {
    const cred = await firebaseAuthModule.signInWithEmailAndPassword(
      firebaseAuthInstance,
      normalizedEmail,
      password,
    );
    currentUser = { uid: cred.user.uid, email: cred.user.email || normalizedEmail, isDemo: false };
    return currentUser;
  } catch (error) {
    throw new Error(mapFirebaseError(error));
  }
}

export async function signUp(email, password) {
  if (!isFirebaseConfigured()) {
    throw new Error("Account registration requires Firebase Authentication to be configured.");
  }
  try {
    const cred = await firebaseAuthModule.createUserWithEmailAndPassword(
      firebaseAuthInstance,
      String(email || "").trim(),
      password,
    );
    currentUser = { uid: cred.user.uid, email: cred.user.email || email, isDemo: false };
    return currentUser;
  } catch (error) {
    throw new Error(mapFirebaseError(error));
  }
}

export async function resetPassword(email) {
  if (!isFirebaseConfigured()) {
    throw new Error("Password reset is available once Firebase Authentication is configured.");
  }
  const normalizedEmail = String(email || "").trim();
  if (!normalizedEmail) {
    throw new Error("Enter your email address first to receive a reset link.");
  }
  try {
    await firebaseAuthModule.sendPasswordResetEmail(firebaseAuthInstance, normalizedEmail);
  } catch (error) {
    throw new Error(mapFirebaseError(error));
  }
}

export async function signOutUser() {
  currentUser = null;
  if (!isFirebaseConfigured()) {
    try {
      sessionStorage.removeItem(AUTH_KEY);
    } catch {
      // Login route will still clear access for the rendered view.
    }
    return;
  }
  await firebaseAuthModule.signOut(firebaseAuthInstance);
}
