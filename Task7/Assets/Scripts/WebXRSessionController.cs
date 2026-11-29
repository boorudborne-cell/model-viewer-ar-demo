using UnityEngine;
using WebXR;

namespace Task7
{
    /// <summary>
    /// Реагирует на вход/выход из WebXR-сессии и логирует возможности устройства.
    /// В AR фон камеры делается прозрачным: браузер показывает видео с камеры
    /// под Unity-канвасом, поэтому сцена должна иметь alpha = 0.
    ///
    /// Состояние читается из WebXRManager каждый кадр, а не только по событию
    /// OnXRChange: у события несколько подписчиков, и если ранний подписчик
    /// бросит исключение, наш обработчик не вызовется.
    ///
    /// Камера принудительно остаётся включённой: в WebXR-пакете WebXRCamera
    /// выключает cameraMain при переходе в VR/AR, а в mono-AR мы используем
    /// ту же камеру как cameraARL. Без этого WebGL-сцена остаётся пустой.
    /// </summary>
    [RequireComponent(typeof(Camera))]
    public class WebXRSessionController : MonoBehaviour
    {
        public Color normalBackground = new Color(0.02f, 0.03f, 0.06f, 1f);

        private static readonly Color transparentBackground = new Color(0f, 0f, 0f, 0f);

        private Camera _camera;
        private WebXRState _appliedState = WebXRState.NORMAL;

        private void Awake()
        {
            _camera = GetComponent<Camera>();
            ApplyState(WebXRState.NORMAL);
        }

        private void Update()
        {
            WebXRManager manager = WebXRManager.Instance;
            WebXRState state = manager != null ? manager.XRState : WebXRState.NORMAL;

            // WebXRCamera может выключить cameraMain раньше, чем придёт NORMAL.
            if (_camera != null && !_camera.enabled) _camera.enabled = true;

            if (state == _appliedState) return;

            _appliedState = state;
            ApplyState(state);
        }

        private void Start()
        {
            WebXRManager manager = WebXRManager.Instance;
            if (manager != null)
            {
                Debug.Log($"[Task7] WebXR ready. AR supported: {manager.isSupportedAR}, VR supported: {manager.isSupportedVR}");
            }
        }

        private void ApplyState(WebXRState state)
        {
            if (_camera == null) return;

            // Solid color в обоих режимах: в AR прозрачный, в 3D — тёмный фон сцены.
            _camera.enabled = true;
            _camera.clearFlags = CameraClearFlags.SolidColor;
            _camera.backgroundColor = state == WebXRState.AR ? transparentBackground : normalBackground;

            Debug.Log($"[Task7] XR state changed: {state}");
        }
    }
}