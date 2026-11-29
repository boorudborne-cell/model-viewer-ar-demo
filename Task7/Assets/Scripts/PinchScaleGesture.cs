using UnityEngine;
using UnityEngine.InputSystem;

namespace Task7
{
    /// <summary>
    /// Масштабирование объекта двумя пальцами (pinch) в WebGL/AR,
    /// а также колесом мыши в редакторе. Жест работает поверх XRI:
    /// при начале pinch ручная ray-интеракция завершается, чтобы
    /// перемещение и масштаб не конфликтовали.
    /// </summary>
    public class PinchScaleGesture : MonoBehaviour
    {
        [Tooltip("Объект, который масштабируется (по умолчанию — этот).")]
        public Transform target;

        [Tooltip("Ссылка на якорь: при жесте объект остаётся на месте.")]
        public ViewerSpaceAnchor anchor;

        [Min(0.01f)] public float minScale = 0.12f;
        [Min(0.05f)] public float maxScale = 1.2f;

        [Tooltip("Чувствительность колеса мыши (редактор/десктоп).")]
        public float wheelSensitivity = 0.12f;

        [Tooltip("Порог изменения расстояния между пальцами, чтобы начать жест, px.")]
        public float pinchThreshold = 4f;

        private bool _pinching;
        private float _startDistance;
        private Vector3 _startScale;
        private bool _releasedAnchor;

        private void Awake()
        {
            if (target == null) target = transform;
            if (anchor == null) anchor = GetComponent<ViewerSpaceAnchor>();
            _startScale = target.localScale;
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
                        _releasedAnchor = false;
                    }

                    if (_startDistance <= 0.001f) return;

                    if (!_releasedAnchor && anchor != null)
                    {
                        anchor.ReleaseAnchor();
                        _releasedAnchor = true;
                    }

                    float factor = distance / _startDistance;
                    Vector3 scale = _startScale * factor;
                    float maxAxis = Mathf.Max(scale.x, scale.y, scale.z);
                    float minAxis = Mathf.Min(scale.x, scale.y, scale.z);
                    if (maxAxis > maxScale) scale *= maxScale / maxAxis;
                    if (minAxis < minScale) scale *= minScale / minAxis;
                    target.localScale = scale;
                    return;
                }
            }

            if (_pinching)
            {
                _pinching = false;
                _startScale = target.localScale;
            }

            // На десктопе удобно проверять масштаб колесом мыши.
            var mouse = Mouse.current;
            if (mouse != null)
            {
                float scroll = mouse.scroll.ReadValue().y;
                if (Mathf.Abs(scroll) > 0.01f)
                {
                    float factor = Mathf.Exp(scroll * wheelSensitivity * 0.01f);
                    Vector3 scale = target.localScale * factor;
                    float maxAxis = Mathf.Max(scale.x, scale.y, scale.z);
                    float minAxis = Mathf.Min(scale.x, scale.y, scale.z);
                    if (maxAxis > maxScale) scale *= maxScale / maxAxis;
                    if (minAxis < minScale) scale *= minScale / minAxis;
                    target.localScale = scale;
                    if (anchor != null) anchor.ReleaseAnchor();
                }
            }
        }

        /// <summary>Возвращает исходный масштаб (вызывается кнопкой «Сброс»).</summary>
        public void ResetScale()
        {
            target.localScale = _startScale;
        }
    }
}