using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.XR.Interaction.Toolkit.Interactables;
using UnityEngine.XR.Interaction.Toolkit.Interactors;
using UnityEngine.XR.Interaction.Toolkit.Interactors.Visuals;

namespace Task7
{
    /// <summary>
    /// Экранный ray-интерактор для WebXR AR на телефоне без контроллеров.
    /// Луч выходит из камеры через точку касания; при касании объекта
    /// запускается ручная XRI-интеракция (StartManualInteraction), поэтому
    /// XR Grab Interactable перемещается вслед за пальцем. Двойной тап
    /// по пустому месту возвращает объект в viewer-space.
    /// </summary>
    [RequireComponent(typeof(XRRayInteractor))]
    public class ScreenTouchRayDriver : MonoBehaviour
    {
        public Camera viewer;
        public ArtifactReset artifact;

        [Tooltip("Максимальная длина луча, м.")]
        public float maxDistance = 10f;

        [Tooltip("Слои, по которым ищется объект. По умолчанию все, кроме Ignore Raycast.")]
        public LayerMask raycastMask = ~0;

        [Tooltip("Показывать луч только во время касания.")]
        public bool showLineOnlyWhileTouching = true;

        public LineRenderer lineRenderer;
        public XRInteractorLineVisual lineVisual;

        private XRRayInteractor _rayInteractor;
        private bool _dragging;
        private float _lastTapTime = -10f;
        private Vector2 _lastTapPosition;

        private void Awake()
        {
            _rayInteractor = GetComponent<XRRayInteractor>();
            if (viewer == null) viewer = Camera.main;

            _rayInteractor.lineType = XRRayInteractor.LineType.StraightLine;
            _rayInteractor.maxRaycastDistance = maxDistance;
            _rayInteractor.enableUIInteraction = false;
            _rayInteractor.hitClosestOnly = true;

            if (lineVisual != null)
            {
                lineVisual.enabled = !showLineOnlyWhileTouching;
                lineVisual.lineLength = maxDistance;
                lineVisual.lineWidth = 0.004f;
            }
            if (lineRenderer != null)
                lineRenderer.enabled = !showLineOnlyWhileTouching;

            // Луч не должен попадать в собственный коллайдер камеры/пола.
            raycastMask &= ~(1 << LayerMask.NameToLayer("Ignore Raycast"));
        }

        private void Update()
        {
            if (viewer == null) return;

            if (TryGetPointer(out Vector2 screenPosition, out bool pressed, out bool pressedThisFrame,
                    out bool releasedThisFrame, out bool multiTouch))
            {
                if (multiTouch)
                {
                    EndDrag();
                    UpdateRay(screenPosition, false);
                    return;
                }

                UpdateRay(screenPosition, pressed);
                if (lineRenderer != null) lineRenderer.enabled = !showLineOnlyWhileTouching || pressed;
                if (lineVisual != null) lineVisual.enabled = !showLineOnlyWhileTouching || pressed;

                if (pressedThisFrame)
                {
                    if (!TryStartDrag(screenPosition))
                        RegisterTap(screenPosition);
                }

                if (releasedThisFrame)
                {
                    EndDrag();
                    if (showLineOnlyWhileTouching)
                    {
                        if (lineRenderer != null) lineRenderer.enabled = false;
                        if (lineVisual != null) lineVisual.enabled = false;
                    }
                }
            }
            else
            {
                EndDrag();
                UpdateRay(new Vector2(Screen.width * 0.5f, Screen.height * 0.5f), false);
            }
        }

        private bool TryGetPointer(out Vector2 position, out bool pressed, out bool pressedThisFrame,
            out bool releasedThisFrame, out bool multiTouch)
        {
            position = new Vector2(Screen.width * 0.5f, Screen.height * 0.5f);
            pressed = pressedThisFrame = releasedThisFrame = multiTouch = false;

            var touchscreen = Touchscreen.current;
            if (touchscreen != null && touchscreen.touches.Count > 0)
            {
                var touch = touchscreen.touches[0];
                if (touch.press.isPressed || touch.press.wasPressedThisFrame || touch.press.wasReleasedThisFrame)
                {
                    position = touch.position.ReadValue();
                    pressed = touch.press.isPressed;
                    pressedThisFrame = touch.press.wasPressedThisFrame;
                    releasedThisFrame = touch.press.wasReleasedThisFrame;
                    multiTouch = touchscreen.touches.Count > 1 &&
                                 touchscreen.touches[1].press.isPressed;
                    return true;
                }

                // Тачскрин есть, но касания нет — на десктопе пробуем мышь.
                // На телефоне Mouse.current == null, поэтому это безопасно.
            }

            var mouse = Mouse.current;
            if (mouse != null)
            {
                position = mouse.position.ReadValue();
                pressed = mouse.leftButton.isPressed;
                pressedThisFrame = mouse.leftButton.wasPressedThisFrame;
                releasedThisFrame = mouse.leftButton.wasReleasedThisFrame;
                return pressed || pressedThisFrame || releasedThisFrame;
            }

            return false;
        }

        private void UpdateRay(Vector2 screenPosition, bool visible)
        {
            Ray ray = viewer.ScreenPointToRay(screenPosition);

            // XRRayInteractor берёт origin из своего Transform, а направление — из forward.
            transform.SetPositionAndRotation(ray.origin, Quaternion.LookRotation(ray.direction, Vector3.up));

            if (lineVisual != null && !lineVisual.enabled && visible)
                lineVisual.enabled = true;
        }

        private bool TryStartDrag(Vector2 screenPosition)
        {
            Ray ray = viewer.ScreenPointToRay(screenPosition);
            if (!Physics.Raycast(ray, out RaycastHit hit, maxDistance, raycastMask,
                    QueryTriggerInteraction.Ignore))
                return false;

            var grab = hit.collider.GetComponentInParent<XRGrabInteractable>();
            if (grab == null) return false;

            IXRSelectInteractable selectable = grab;
            _rayInteractor.StartManualInteraction(selectable);
            _dragging = true;
            if (lineRenderer != null) lineRenderer.enabled = true;
            if (lineVisual != null) lineVisual.enabled = true;

            var feedback = grab.GetComponent<ArtifactInteractionFeedback>();
            if (feedback != null) feedback.Flash();

            Debug.Log("[Task7] Touch ray drag started: " + grab.name);
            return true;
        }

        private void EndDrag()
        {
            if (!_dragging) return;
            _rayInteractor.EndManualInteraction();
            _dragging = false;
            Debug.Log("[Task7] Touch ray drag ended");
        }

        private void RegisterTap(Vector2 position)
        {
            if (Time.unscaledTime - _lastTapTime <= 0.38f &&
                Vector2.Distance(position, _lastTapPosition) < 80f)
            {
                if (artifact != null)
                {
                    artifact.ResetToViewer();
                    Debug.Log("[Task7] Double tap: artifact reset to viewer-space");
                }
                _lastTapTime = -10f;
                return;
            }

            _lastTapTime = Time.unscaledTime;
            _lastTapPosition = position;
        }
    }
}