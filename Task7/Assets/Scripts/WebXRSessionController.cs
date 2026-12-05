using UnityEngine;
using WebXR;

namespace Task7
{
    /// <summary>
    /// Управляет состоянием основной камеры при входе/выходе из WebXR AR:
    /// делает фон прозрачным в AR, сбрасывает позу и проекцию при возврате в 3D
    /// и кэширует реальную проекционную матрицу WebXR для точного raycast по касаниям.
    /// </summary>
    [RequireComponent(typeof(Camera))]
    public class WebXRSessionController : MonoBehaviour
    {
        public Color normalBackground = new Color(0.02f, 0.03f, 0.06f, 1f);

        private static readonly Color transparentBackground = new Color(0f, 0f, 0f, 0f);

        private Camera _camera;
        private WebXRState _appliedState = WebXRState.NORMAL;
        private float _normalFov = 60f;
        private Vector3 _normalLocalPos;
        private Quaternion _normalLocalRot = Quaternion.identity;

        private Matrix4x4 _arProjectionMatrix = Matrix4x4.identity;
        private bool _hasArProjection;

        public bool IsInAR => _appliedState == WebXRState.AR;

        private void Awake()
        {
            _camera = GetComponent<Camera>();
            _normalFov = _camera.fieldOfView;
            _normalLocalPos = transform.localPosition;
            _normalLocalRot = transform.localRotation;
            ApplyState(WebXRState.NORMAL);
        }

        private void OnEnable()
        {
            WebXRManager.OnHeadsetUpdate += OnHeadsetUpdate;
        }

        private void OnDisable()
        {
            WebXRManager.OnHeadsetUpdate -= OnHeadsetUpdate;
        }

        private void Start()
        {
            WebXRManager manager = WebXRManager.Instance;
            if (manager != null)
            {
                Debug.Log($"[Task7] WebXR ready. AR supported: {manager.isSupportedAR}, VR supported: {manager.isSupportedVR}");
            }
        }

        private void Update()
        {
            WebXRManager manager = WebXRManager.Instance;
            WebXRState state = manager != null ? manager.XRState : WebXRState.NORMAL;

            if (_camera != null && !_camera.enabled) _camera.enabled = true;

            if (state == _appliedState) return;

            _appliedState = state;
            ApplyState(state);
        }

        private void OnHeadsetUpdate(Matrix4x4 leftProjectionMatrix, Matrix4x4 rightProjectionMatrix)
        {
            if (Mathf.Abs(leftProjectionMatrix.m00) > 0.0001f &&
                Mathf.Abs(leftProjectionMatrix.m11) > 0.0001f)
            {
                _arProjectionMatrix = leftProjectionMatrix;
                _hasArProjection = true;
            }
        }

        /// <summary>
        /// Строит мировой луч из экранной точки касания с учётом реальной
        /// WebXR-проекции камеры в AR (иначе использует Camera.ScreenPointToRay).
        /// </summary>
        public Ray ScreenPointToARRay(Vector2 screenPosition)
        {
            if (_appliedState == WebXRState.AR && _hasArProjection &&
                Screen.width > 0 && Screen.height > 0)
            {
                float ndcX = (screenPosition.x / Screen.width) * 2f - 1f;
                float ndcY = (screenPosition.y / Screen.height) * 2f - 1f;

                Matrix4x4 invProj = _arProjectionMatrix.inverse;
                Vector4 nearView = invProj * new Vector4(ndcX, ndcY, -1f, 1f);
                if (Mathf.Abs(nearView.w) > 1e-5f)
                {
                    nearView /= nearView.w;
                    // OpenGL view space смотрит вдоль -Z, Unity Transform — вдоль +Z.
                    Vector3 localDir = new Vector3(nearView.x, nearView.y, -nearView.z).normalized;
                    Vector3 worldDir = transform.TransformDirection(localDir);
                    return new Ray(transform.position, worldDir);
                }
            }

            return _camera != null
                ? _camera.ScreenPointToRay(screenPosition)
                : new Ray(transform.position, transform.forward);
        }

        private void ApplyState(WebXRState state)
        {
            if (_camera == null) return;

            _camera.enabled = true;
            _camera.clearFlags = CameraClearFlags.SolidColor;
            _camera.backgroundColor = state == WebXRState.AR ? transparentBackground : normalBackground;

            if (state == WebXRState.NORMAL)
            {
                _hasArProjection = false;
                _camera.fieldOfView = _normalFov;
                _camera.ResetProjectionMatrix();
                transform.SetLocalPositionAndRotation(_normalLocalPos, _normalLocalRot);
            }

            Debug.Log($"[Task7] XR state changed: {state}");
        }
    }
}
