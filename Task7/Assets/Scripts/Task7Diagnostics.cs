using System.Linq;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.XR.Interaction.Toolkit;
using WebXR;
using WebXR.InputSystem;

namespace Task7
{
    /// <summary>
    /// Диагностика для проверки в WebGL-консоли: XRI Manager на месте,
    /// bridge создал устройства WebXRController, доступен Touchscreen.
    /// </summary>
    public class Task7Diagnostics : MonoBehaviour
    {
        public Camera viewer;
        public Transform artifact;

        private int _lastControllerCount = -1;
        private int _lastTouchscreenCount = -1;
        private bool _sceneLogged;

        private void Start()
        {
            var manager = FindFirstObjectByType<XRInteractionManager>();
            Debug.Log("[Task7] XRI manager: " + (manager != null ? "OK" : "MISSING") +
                      ", bridge: " + (FindFirstObjectByType<WebXRInputSystem>() != null ? "OK" : "MISSING") +
                      ", touchscreen: " + (Touchscreen.current != null ? "OK" : "none") +
                      ", mouse: " + (Mouse.current != null ? "OK" : "none"));
            WebXRManager.OnXRChange += OnXRChange;
        }

        private void OnDestroy()
        {
            WebXRManager.OnXRChange -= OnXRChange;
        }

        private void Update()
        {
            int controllers = System.Linq.Enumerable.Count(
                InputSystem.devices, d => d is WebXR.InputSystem.WebXRController);
            if (controllers != _lastControllerCount)
            {
                _lastControllerCount = controllers;
                Debug.Log($"[Task7] WebXR controllers via bridge: {controllers}");
            }

            int touchscreens = System.Linq.Enumerable.Count(
                InputSystem.devices, d => d is Touchscreen);
            if (touchscreens != _lastTouchscreenCount)
            {
                _lastTouchscreenCount = touchscreens;
                Debug.Log($"[Task7] Touchscreen devices: {touchscreens}");
            }

            if (!_sceneLogged && Time.time > 2f)
            {
                _sceneLogged = true;
                LogSceneState();
            }
        }

        private void LogSceneState()
        {
            var camera = viewer != null ? viewer : Camera.main;
            var managers = FindObjectsByType<WebXRManager>(FindObjectsInactive.Include);
            string cameraInfo = "none";
            if (camera != null)
            {
                cameraInfo = $"enabled={camera.enabled}, pos={camera.transform.position}, " +
                             $"fwd={camera.transform.forward}, clear={camera.clearFlags}";
            }

            string artifactInfo = "none";
            if (artifact != null)
            {
                var renderer = artifact.GetComponent<Renderer>();
                artifactInfo = $"pos={artifact.position}, scale={artifact.localScale}, " +
                               $"renderer={renderer != null && renderer.enabled}, " +
                               $"visible={renderer != null && renderer.isVisible}";
            }

            Debug.Log($"[Task7] Scene: camera({cameraInfo}), artifact({artifactInfo}), " +
                      $"webxrManagers={managers.Length}, active={WebXRManager.Instance != null && WebXRManager.Instance.enabled}");
        }

        private void OnXRChange(WebXRState state, int viewsCount, Rect leftRect, Rect rightRect)
        {
            Debug.Log($"[Task7] XR state: {state}, views: {viewsCount}");
        }
    }
}