using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.XR.Interaction.Toolkit.Interactables;

namespace Task7
{

    public class PinchScaleGesture : MonoBehaviour
    {
        [Tooltip("Объект, который масштабируется (по умолчанию — этот).")]
        public Transform target;

        [Tooltip("Ссылка на якорь: при жесте объект остаётся на месте.")]
        public ViewerSpaceAnchor anchor;

        [Tooltip("Экранный драйвер, чтобы гарантированно завершить захват.")]
        public ScreenTouchRayDriver touchDriver;

        [Tooltip("Привязка к AR-поверхности: при масштабировании нижняя грань остаётся на поверхности.")]
        public WebXRARSurfacePlacer surfacePlacer;

        [Min(0.01f)] public float minScale = 0.12f;

        [Tooltip("Верхний предел localScale. Куб не должен накрывать камеру.")]
        [Min(0.05f)] public float maxScale = 0.5f;

        [Tooltip("Чувствительность колеса мыши (редактор/десктоп).")]
        public float wheelSensitivity = 0.12f;

        [Tooltip("Порог изменения расстояния между пальцами, чтобы начать жест, px.")]
        public float pinchThreshold = 4f;

        [Tooltip("Минимальный зазор от камеры до поверхности куба, м.")]
        public float cameraClearance = 0.18f;

        [Tooltip("Минимальная дистанция до камеры при масштабировании, м.")]
        public float minViewerDistance = 1.0f;

        private bool _pinching;
        private float _startDistance;
        private Vector3 _startScale;
        private Vector3 _initialScale;
        private XRGrabInteractable _grab;

        private void Awake()
        {
            if (target == null) target = transform;
            if (anchor == null) anchor = GetComponent<ViewerSpaceAnchor>();
            if (touchDriver == null) touchDriver = FindFirstObjectByType<ScreenTouchRayDriver>();
            if (surfacePlacer == null) surfacePlacer = GetComponent<WebXRARSurfacePlacer>();
            if (minViewerDistance <= 0.01f) minViewerDistance = 1.0f;

            _initialScale = target.localScale;
            _startScale = _initialScale;

            _grab = GetComponent<XRGrabInteractable>();
            if (_grab != null) _grab.trackScale = false;
        }

        private void Update()
        {
            var touchscreen = Touchscreen.current;
            if (touchscreen != null && touchscreen.touches.Count > 1)
            {
                var first = touchscreen.touches[0];
                var second = touchscreen.touches[1];
                bool bothPressed = first.press.isPressed && second.press.isPressed;

                if (bothPressed)
                {
                    Vector2 a = first.position.ReadValue();
                    Vector2 b = second.position.ReadValue();
                    float distance = Vector2.Distance(a, b);

                    if (!_pinching)
                    {
                        if (distance < pinchThreshold) return;

                        _pinching = true;
                        _startDistance = Mathf.Max(distance, 1f);
                        _startScale = target.localScale;

                        // Сначала отпускаем XRI-захват, затем масштабируем.
                        if (touchDriver != null) touchDriver.CancelDrag();
                        if (anchor != null) anchor.ReleaseAnchor();
                    }

                    if (_startDistance <= 0.001f) return;

                    float factor = distance / _startDistance;
                    Vector3 scale = _startScale * factor;
                    scale = ClampScale(scale);
                    target.localScale = scale;
                    ApplyPostScaleConstraint();
                    return;
                }
            }

            if (_pinching)
            {
                _pinching = false;
                _startScale = target.localScale;

                Transform cam = anchor != null && anchor.viewer != null
                    ? anchor.viewer
                    : (Camera.main != null ? Camera.main.transform : null);
                float distance = cam != null ? Vector3.Distance(cam.position, target.position) : -1f;
                Debug.Log($"[Task7] Pinch end: scale={target.localScale}, " +
                          $"pos={target.position}, distance={distance:0.00}, min={minViewerDistance:0.00}");
            }

            // На десктопе удобно проверять масштаб колесом мыши.
            var mouse = Mouse.current;
            if (mouse != null)
            {
                float scroll = mouse.scroll.ReadValue().y;
                if (Mathf.Abs(scroll) > 0.01f)
                {
                    float factor = Mathf.Exp(scroll * wheelSensitivity * 0.01f);
                    target.localScale = ClampScale(target.localScale * factor);
                    if (anchor != null) anchor.ReleaseAnchor();
                    ApplyPostScaleConstraint();
                }
            }
        }

        private Vector3 ClampScale(Vector3 scale)
        {
            float maxAxis = Mathf.Max(scale.x, scale.y, scale.z);
            float minAxis = Mathf.Min(scale.x, scale.y, scale.z);
            if (maxAxis > maxScale) scale *= maxScale / maxAxis;
            if (minAxis < minScale) scale *= minScale / minAxis;
            return scale;
        }

        private void ApplyPostScaleConstraint()
        {
            if (surfacePlacer != null && surfacePlacer.IsAnchoredToSurface)
            {
                surfacePlacer.RefreshSurfaceSnap();
                return;
            }

            KeepOutsideCamera();
        }

        /// <summary>
        /// Не даёт кубу «съесть» камеру: иначе луч начинается внутри коллайдера,
        /// Physics.Raycast не находит объект, и перетаскивание перестаёт работать.
        /// </summary>
        private void KeepOutsideCamera()
        {
            Transform cam = anchor != null && anchor.viewer != null
                ? anchor.viewer
                : (Camera.main != null ? Camera.main.transform : null);
            if (cam == null) return;

            Vector3 delta = target.position - cam.position;
            float radius = target.lossyScale.magnitude * 0.5f;
            float minDistance = Mathf.Max(radius + cameraClearance, minViewerDistance);
            if (delta.sqrMagnitude >= minDistance * minDistance) return;

            Vector3 direction = delta.sqrMagnitude > 0.0001f ? delta.normalized : cam.forward;
            target.position = cam.position + direction * minDistance;
        }

        /// <summary>Возвращает исходный масштаб (вызывается кнопкой «Сброс»).</summary>
        public void ResetScale()
        {
            target.localScale = _initialScale;
            _startScale = _initialScale;
        }
    }
}