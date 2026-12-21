/* Public settings for the shared storage. These values are not secret:
   Firebase web keys are meant to be in the page, and the database rules protect the data.
   Fill in FIREBASE_CONFIG from: Firebase console > Project settings > Your apps > Web app.
   While it is empty, the app keeps its data only on the phone it runs on. */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCzzBSbrybkS4d-6yiHKZHFmHt-xkVIPAk",
  authDomain: "sorek-house.firebaseapp.com",
  projectId: "sorek-house",
  appId: "1:973779235663:web:3ff5b0a9d647ffeeea8b3a",
};

/* The family's home: when set, the site opens this home for everyone, with no code to type.
   Leave empty to let each family create or join a home with a code. */
window.HOME_FAMILY = "SOREKVD6VD9VEC";

/* Public key for push notifications. Its private half is the VAPID_PRIVATE_KEY secret of the GitHub repository. */
window.VAPID_PUBLIC_KEY = "BFGhlXjOz00fPQjlMq6iETkc54LCNgU-x6WVBcJsQxDmxokFQv7Z3nC-D6jWGLBaBUYxP-1lz36-mlNSq0erCUM";
