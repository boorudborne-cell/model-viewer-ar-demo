using UnityEngine;
using UnityEngine.XR;
using UnityEngine.XR.Interaction.Toolkit;
using UnityEngine.XR.Interaction.Toolkit.Interactors;
using UnityEngine.XR.Interaction.Toolkit.Interactors.Visuals;

namespace Task7
{
    /// <summary>
    /// Пока WebXR не сообщил о реальном контроллере, его луч и модель скрыты.
    /// На телефоне в AR контроллеров нет — работает экранный Touch Ray,
    /// на Quest/VR bridge создаёт устройство, и контроллер включается.
    /// </summary>
    public class ControllerPresenceGate : MonoBehaviour
    {
#pragma warning disable 0618
        public ActionBasedController controller;
#pragma warning restore 0618
        public XRRayInteractor rayInteractor;
        public XRInteractorLineVisual lineVisual;
        public LineRenderer lineRenderer;
        public GameObject model;

        private bool _lastState;
        private bool _initialized;

        private void Awake()
        {
            // Сразу гасим луч/модель, иначе на телефоне на один кадр
            // появляется синяя стрелка от нетрекинг-контроллера.
            Apply(false);
        }

        private void Update()
        {
            bool tracked = false;
#pragma warning disable 0618
            if (controller != null && controller.currentControllerState != null)
            {
                var state = controller.currentControllerState;
                tracked = state.isTracked &&
                          (state.inputTrackingState & InputTrackingState.Position) != 0;
            }
#pragma warning restore 0618

            if (!_initialized || tracked != _lastState)
                Apply(tracked);
        }

        private void Apply(bool tracked)
        {
            _initialized = true;
            _lastState = tracked;

            if (rayInteractor != null) rayInteractor.enabled = tracked;
            if (lineVisual != null) lineVisual.enabled = tracked;
            if (lineRenderer != null) lineRenderer.enabled = tracked;
            if (model != null) model.SetActive(tracked);
        }
    }
}