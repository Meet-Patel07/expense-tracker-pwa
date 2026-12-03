// Optional Firebase configuration for real Google Sign-In & Cloud Auth.
// Leave values empty to use built-in offline/local Email & Guest accounts.
// To enable Google Sign-In:
// 1. Create a free project at https://console.firebase.google.com
// 2. Enable Authentication -> Email/Password and Google providers
// 3. Add your Netlify domain under Authorized domains
// 4. Paste your firebaseConfig object below and redeploy.
window.EXPENSE_AUTH_CONFIG = {
  firebase: {
    apiKey: "",
    authDomain: "",
    projectId: "",
    appId: "",
  },
};
