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
        public WebXRARSurfacePlacer surfacePlacer;

        private int _lastControllerCount = -1;
        private int _lastTouchscreenCount = -1;
        private bool _sceneLogged;

        private float _fps;
        private float _fpsTime;
        private int _fpsFrames;
        private string _fpsText = "-- FPS";
        private float _deviceCheckTime;
        private Texture2D _fpsBackground;
        private GUIStyle _fpsBox;
        private GUIStyle _fpsLabel;

        private void Start()
        {
            var manager = FindAnyObjectByType<XRInteractionManager>();
            Debug.Log("[Task7] XRI manager: " + (manager != null ? "OK" : "MISSING") +
                      ", bridge: " + (FindAnyObjectByType<WebXRInputSystem>() != null ? "OK" : "MISSING") +
                      ", touchscreen: " + (Touchscreen.current != null ? "OK" : "none") +
                      ", mouse: " + (Mouse.current != null ? "OK" : "none"));
            WebXRManager.OnXRChange += OnXRChange;
        }

        private void OnDestroy()
        {
            WebXRManager.OnXRChange -= OnXRChange;
            if (_fpsBackground != null) Destroy(_fpsBackground);
        }

        private void OnGUI()
        {
            EnsureFpsStyles();
            GUI.Box(new Rect(14f, 52f, 110f, 30f), GUIContent.none, _fpsBox);
            GUI.Label(new Rect(18f, 52f, 102f, 30f), _fpsText, _fpsLabel);

            if (surfacePlacer != null && surfacePlacer.IsInAR)
            {
                string status = surfacePlacer.IsAnchoredToSurface
                    ? "Поверхность: приклеен"
                    : (surfacePlacer.HasActiveHit ? "Поверхность: найдена" : "Наведите на поверхность...");
                GUI.Box(new Rect(14f, 88f, 230f, 30f), GUIContent.none, _fpsBox);
                GUI.Label(new Rect(18f, 88f, 222f, 30f), status, _fpsLabel);
            }
        }

        private void EnsureFpsStyles()
        {
            if (_fpsBox != null) return;

            _fpsBackground = new Texture2D(1, 1, TextureFormat.RGBA32, false);
            _fpsBackground.SetPixel(0, 0, new Color(0.02f, 0.04f, 0.07f, 0.72f));
            _fpsBackground.Apply();

            _fpsBox = new GUIStyle(GUI.skin.box);
            _fpsBox.normal.background = _fpsBackground;

            _fpsLabel = new GUIStyle(GUI.skin.label)
            {
                fontSize = 15,
                fontStyle = FontStyle.Bold,
                alignment = TextAnchor.MiddleLeft
            };
            _fpsLabel.normal.textColor = new Color(0.80f, 0.95f, 1f);
        }

        private void Update()
        {
            _fpsFrames++;
            _fpsTime += Time.unscaledDeltaTime;
            if (_fpsTime >= 0.25f)
            {
                _fps = _fpsFrames / _fpsTime;
                _fpsFrames = 0;
                _fpsTime = 0f;
                _fpsText = _fps.ToString("0") + " FPS";
            }

            // Опрос устройств раз в 0.5 с: LINQ/перечисление каждый кадр
            // даёт лишние аллокации и микро-фризы в WebGL.
            _deviceCheckTime += Time.unscaledDeltaTime;
            if (_deviceCheckTime >= 0.5f)
            {
                _deviceCheckTime = 0f;

                int controllers = 0;
                int touchscreens = 0;
                var devices = InputSystem.devices;
                for (int i = 0; i < devices.Count; i++)
                {
                    var device = devices[i];
                    if (device is WebXR.InputSystem.WebXRController) controllers++;
                    if (device is Touchscreen) touchscreens++;
                }

                if (controllers != _lastControllerCount)
                {
                    _lastControllerCount = controllers;
                    Debug.Log($"[Task7] WebXR controllers via bridge: {controllers}");
                }

                if (touchscreens != _lastTouchscreenCount)
                {
                    _lastTouchscreenCount = touchscreens;
                    Debug.Log($"[Task7] Touchscreen devices: {touchscreens}");
                }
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