/* Public settings for the shared storage. These values are not secret:
   Firebase web keys are meant to be in the page, and the database rules protect the data.
   Fill in FIREBASE_CONFIG from: Firebase console > Project settings > Your apps > Web app.
   While it is empty, the app keeps its data only on the phone it runs on. */
window.FIREBASE_CONFIG = {
  // apiKey: "...",
  // authDomain: "...",
  // projectId: "...",
  // appId: "...",
};

/* Public key for push notifications. Its private half is the VAPID_PRIVATE_KEY secret of the GitHub repository. */
window.VAPID_PUBLIC_KEY = "BFGhlXjOz00fPQjlMq6iETkc54LCNgU-x6WVBcJsQxDmxokFQv7Z3nC-D6jWGLBaBUYxP-1lz36-mlNSq0erCUM";
