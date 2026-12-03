"use strict";

(() => {
  const installButton = document.getElementById("install-app");
  const installStatus = document.getElementById("install-status");
  const offlineNotice = document.getElementById("offline-notice");
  const updateNotice = document.getElementById("update-notice");
  const updateStatus = document.getElementById("update-status");
  const updateButton = document.getElementById("apply-update");
  let installPrompt = null;
  let applyingUpdate = false;

  document.getElementById("install-guide-link").addEventListener("click", () => {
    document.getElementById("install-guide").open = true;
  });

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
    installButton.hidden = false;
  });

  installButton.addEventListener("click", async () => {
    if (!installPrompt) return;
    const prompt = installPrompt;
    installPrompt = null;
    installButton.hidden = true;
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === "accepted") installStatus.textContent = "홈 화면에서 코토바를 열 수 있어요.";
    } catch {
      installStatus.textContent = "브라우저 메뉴에서 홈 화면에 추가해 주세요.";
    }
  });

  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    installButton.hidden = true;
    installStatus.textContent = "홈 화면에서 코토바를 열 수 있어요.";
  });

  function updateConnectionNotice() {
    offlineNotice.hidden = navigator.onLine;
  }
  window.addEventListener("online", updateConnectionNotice);
  window.addEventListener("offline", updateConnectionNotice);
  updateConnectionNotice();

  if (!window.isSecureContext || !["https:", "http:"].includes(location.protocol) ||
    !("serviceWorker" in navigator)) {
    installStatus.textContent = "홈 화면 설치와 오프라인 준비는 HTTPS 배포 주소에서 사용할 수 있어요.";
    return;
  }

  const workers = navigator.serviceWorker;
  workers.addEventListener("controllerchange", () => {
    if (applyingUpdate) location.reload();
  });

  workers.register("./sw.js", { updateViaCache: "none" }).then((registration) => {
    const showUpdate = () => {
      updateNotice.hidden = !registration.waiting;
    };
    const watchInstallation = () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => {
        showUpdate();
        if (worker.state === "redundant" && !registration.active) {
          installStatus.textContent = "오프라인 준비에 실패했어요. 인터넷에 연결한 뒤 페이지를 다시 열어 주세요.";
        }
      });
    };
    showUpdate();
    watchInstallation();
    registration.addEventListener("updatefound", watchInstallation);

    workers.ready.then(() => {
      if (!installStatus.textContent) installStatus.textContent = "오프라인 학습 준비가 끝났어요.";
    });
    updateButton.addEventListener("click", () => {
      if (!registration.waiting) return;
      applyingUpdate = true;
      updateButton.disabled = true;
      updateStatus.textContent = "새 버전을 적용하고 있어요.";
      registration.waiting.postMessage("KOTOBA_APPLY_UPDATE");
    });
    const checkForUpdate = () => {
      if (navigator.onLine) registration.update().catch(() => {});
    };
    window.addEventListener("online", checkForUpdate);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") checkForUpdate();
    });
  }).catch(() => {
    installStatus.textContent = "오프라인 준비에 실패했어요. 인터넷에 연결한 뒤 페이지를 다시 열어 주세요.";
  });
})();
