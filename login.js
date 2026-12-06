
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";

import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

import {
  getFirestore,
  doc,
  getDoc
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import {
  registerFuelConnectPasskey,
  authenticateFuelConnectPasskey
} from "./passkey.js";

const firebaseConfig = {
  apiKey: "AIzaSyDzYN13ha9KSS4Q6CNn4GiegCzeNdLfI5I",
  authDomain: "fuelconnect-nigeria.firebaseapp.com",
  projectId: "fuelconnect-nigeria",
  storageBucket: "fuelconnect-nigeria.firebasestorage.app",
  messagingSenderId: "346356529363",
  appId: "1:346356529363:web:e3ba160b4dd76f1ae5fc26",
  measurementId: "G-YNT0B08YF1"
};

const app = initializeApp(firebaseConfig);

initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(
    "6Lc01zQuAAAAAF311EEQsaUrN2V4LQcZDDICzRJj"
  ),
  isTokenAutoRefreshEnabled: true
});

const auth = getAuth(app);
const db = getFirestore(app);

const loginForm = document.getElementById("loginForm");
const loginMessage = document.getElementById("loginMessage");
const passkeySection = document.getElementById("passkeySection");
const registerPasskeyButton = document.getElementById("registerPasskeyButton");
const passkeyMessage = document.getElementById("passkeyMessage");

let currentUser = null;
let dashboardUrl = "";

function showOfflineMessage() {
  if (loginMessage) {
    loginMessage.textContent =
      "No Internet Connection — Please connect to the internet to use FuelConnect Nigeria.";
  }
}

window.addEventListener("offline", showOfflineMessage);

window.addEventListener("online", () => {
  if (loginMessage) {
    loginMessage.textContent = "Internet connection restored. You can continue.";
  }
});

if (!navigator.onLine) showOfflineMessage();

function getDashboard(role) {
  if (role === "super_admin") return "admin.html";
  if (role === "buyer") return "buyer-dashboard.html";
  if (role === "supplier") return "supplier-dashboard.html";
  return "";
}

if (loginForm && loginMessage) {
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!navigator.onLine) {
      showOfflineMessage();
      return;
    }

    const email = document.getElementById("email").value.trim();
    const password = document.getElementById("password").value;
    const selectedRole = document.getElementById("role").value;

    loginMessage.textContent = "Signing in...";
    if (passkeySection) passkeySection.hidden = true;

    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      const user = result.user;

      const userRef = doc(db, "users", user.uid);
      const userSnap = await getDoc(userRef);

      if (!userSnap.exists()) {
        await signOut(auth);
        loginMessage.textContent =
          "Your account role has not been assigned yet. Please contact support.";
        return;
      }

      const userData = userSnap.data();

      if (
        userData.role !== selectedRole ||
        !["active", "pending"].includes(userData.status) ||
        (selectedRole === "buyer" && userData.status !== "active")
      ) {
        await signOut(auth);
        loginMessage.textContent =
          "Account type or account status is not valid. Please contact support.";
        return;
      }

      dashboardUrl = getDashboard(userData.role);

      if (!dashboardUrl) {
        await signOut(auth);
        loginMessage.textContent =
          "Unrecognized account role. Please contact support.";
        return;
      }

      currentUser = user;
if (passkeySection) passkeySection.hidden = false;

loginMessage.textContent =
  "Sign-in successful. Tap Verify Passkey to continue.";
if (passkeyMessage) {
  passkeyMessage.textContent =
    "Choose Verify Passkey if you have registered one, or Register Passkey if this is your first time.";
}

    } catch (error) {
      console.error("FuelConnect login error:", error);

      if (
        !navigator.onLine ||
        error.code === "auth/network-request-failed"
      ) {
        showOfflineMessage();
      } else if (error.code === "auth/invalid-credential") {
        loginMessage.textContent = "Email or password is incorrect.";
      } else if (error.code === "permission-denied") {
        loginMessage.textContent =
          "Account access is not configured yet. Please contact support.";
      } else {
        loginMessage.textContent =
          error.message || "Unable to sign in. Please try again.";
      }
    }
  });
}
const verifyPasskeyButton =
  document.getElementById("verifyPasskeyButton");

if (verifyPasskeyButton) {
  verifyPasskeyButton.addEventListener("click", async () => {
    if (!currentUser || !dashboardUrl) {
      passkeyMessage.textContent = "Please sign in first.";
      return;
    }

    verifyPasskeyButton.disabled = true;
    passkeyMessage.textContent =
      "Follow your device instructions to verify your Passkey.";

    try {
      const result = await authenticateFuelConnectPasskey(currentUser);

if (!result.sessionToken) {
  throw new Error("Passkey session was not created. Please try again.");
}

sessionStorage.setItem(
  "fuelconnectPasskeySession",
  result.sessionToken
);
      passkeyMessage.textContent =
        "Passkey verified. Opening your dashboard...";
      const requestedProduct = new URLSearchParams(
  window.location.search
).get("product");

const allowedProducts = ["PMS", "AGO", "DPK", "ATK", "LPG"];

const destination =
  dashboardUrl === "buyer-dashboard.html" &&
  allowedProducts.includes(requestedProduct)
    ? dashboardUrl + "?product=" + encodeURIComponent(requestedProduct)
    : dashboardUrl;

window.location.href = destination;
    } catch (error) {
      console.error("Passkey verification error:", error);
      passkeyMessage.textContent =
        error.message || "Passkey verification failed. Please try again.";
      verifyPasskeyButton.disabled = false;
    }
  });
}

if (registerPasskeyButton) {
  registerPasskeyButton.addEventListener("click", async () => {
    if (!currentUser || !dashboardUrl) {
      passkeyMessage.textContent = "Please sign in first.";
      return;
    }

    registerPasskeyButton.disabled = true;
    passkeyMessage.textContent =
      "Follow your device instructions to register your fingerprint, face unlock or PIN.";

    try {
      await registerFuelConnectPasskey(currentUser);
      passkeyMessage.textContent =
        "Passkey registered successfully. Opening your dashboard...";
      const requestedProduct = new URLSearchParams(
  window.location.search
).get("product");

const allowedProducts = ["PMS", "AGO", "DPK", "ATK", "LPG"];

const destination =
  dashboardUrl === "buyer-dashboard.html" &&
  allowedProducts.includes(requestedProduct)
    ? dashboardUrl + "?product=" + encodeURIComponent(requestedProduct)
    : dashboardUrl;

window.location.href = destination;
    } catch (error) {
      console.error("Passkey registration error:", error);
      passkeyMessage.textContent =
        error.message || "Unable to register Passkey. Please try again.";
      registerPasskeyButton.disabled = false;
    }
  });
}

const forgotPasswordLink =
  document.getElementById("forgotPasswordLink");

if (forgotPasswordLink) {
  forgotPasswordLink.addEventListener("click", async (event) => {
    event.preventDefault();

    if (!navigator.onLine) {
      showOfflineMessage();
      return;
    }

    const email = document.getElementById("email").value.trim();

    if (!email) {
      loginMessage.textContent =
        "Please enter your email address first.";
      return;
    }

    loginMessage.textContent = "Sending password reset email...";

    try {
      await sendPasswordResetEmail(auth, email);
      loginMessage.textContent =
        "If an account exists with this email, a password reset link will be sent. Please check your inbox.";
    } catch (error) {
      console.error("Password reset error:", error);

      if (
        !navigator.onLine ||
        error.code === "auth/network-request-failed"
      ) {
        showOfflineMessage();
      } else {
        loginMessage.textContent =
          "Unable to send reset email. Please check your email address and try again.";
      }
    }
  });
}
