using UnityEngine;
using UnityEngine.XR.Interaction.Toolkit;
using UnityEngine.XR.Interaction.Toolkit.Interactables;

namespace Task7
{
    /// <summary>
    /// Визуальный отклик на взаимодействие с XR Grab Interactable:
    /// подсветка при наведении, смена цвета и emission при захвате,
    /// вспышка при активации и контурная обводка. При первом захвате
    /// объект отпускается из viewer-space, чтобы его можно было двигать.
    /// </summary>
    [RequireComponent(typeof(XRGrabInteractable))]
    public class ArtifactInteractionFeedback : MonoBehaviour
    {
        [Header("Цвета")]
        public Color baseColor = new Color(0.10f, 0.72f, 0.85f, 1f);
        public Color hoverColor = new Color(0.20f, 0.92f, 1f, 1f);
        public Color selectColor = new Color(1f, 0.58f, 0.12f, 1f);
        public Color flashColor = Color.white;

        [Header("Emission")]
        public float baseEmission = 0.25f;
        public float hoverEmission = 0.85f;
        public float selectEmission = 1.5f;

        [Range(1f, 30f)]
        public float colorSharpness = 12f;

        [Header("Ссылки")]
        public MeshRenderer outlineRenderer;
        public ViewerSpaceAnchor anchor;

        private XRGrabInteractable _grab;
        private Material _material;
        private Color _currentColor;
        private float _currentEmission;
        private float _flash;
        private bool _hovered;
        private bool _selected;

        public bool IsSelected => _selected;
        public bool IsHovered => _hovered;

        private void Awake()
        {
            _grab = GetComponent<XRGrabInteractable>();
            var renderer = GetComponent<MeshRenderer>();
            if (renderer != null)
            {
                // material (а не sharedMaterial) — экземпляр только для этого объекта.
                _material = renderer.material;
                if (_material.HasProperty("_BaseColor")) baseColor = _material.GetColor("_BaseColor");
            }

            if (anchor == null) anchor = GetComponent<ViewerSpaceAnchor>();
            if (outlineRenderer != null) outlineRenderer.enabled = false;

            _currentColor = baseColor;
            _currentEmission = baseEmission;
            ApplyVisuals();
        }

        private void OnEnable()
        {
            _grab.hoverEntered.AddListener(OnHoverEntered);
            _grab.hoverExited.AddListener(OnHoverExited);
            _grab.selectEntered.AddListener(OnSelectEntered);
            _grab.selectExited.AddListener(OnSelectExited);
            _grab.activated.AddListener(OnActivated);
        }

        private void OnDisable()
        {
            _grab.hoverEntered.RemoveListener(OnHoverEntered);
            _grab.hoverExited.RemoveListener(OnHoverExited);
            _grab.selectEntered.RemoveListener(OnSelectEntered);
            _grab.selectExited.RemoveListener(OnSelectExited);
            _grab.activated.RemoveListener(OnActivated);
        }

        private void Update()
        {
            Color targetColor = _selected ? selectColor : _hovered ? hoverColor : baseColor;
            float targetEmission = _selected ? selectEmission : _hovered ? hoverEmission : baseEmission;

            if (_flash > 0f)
            {
                targetColor = Color.Lerp(targetColor, flashColor, _flash);
                targetEmission += 2.2f * _flash;
                _flash = Mathf.MoveTowards(_flash, 0f, Time.deltaTime * 2.6f);
            }

            float t = 1f - Mathf.Exp(-colorSharpness * Time.deltaTime);
            _currentColor = Color.Lerp(_currentColor, targetColor, t);
            _currentEmission = Mathf.Lerp(_currentEmission, targetEmission, t);
            ApplyVisuals();

            if (outlineRenderer != null)
            {
                outlineRenderer.enabled = _hovered || _selected;
                if (outlineRenderer.enabled)
                {
                    var outlineMaterial = outlineRenderer.material;
                    Color outlineColor = _selected ? selectColor : hoverColor;
                    if (outlineMaterial.HasProperty("_BaseColor"))
                        outlineMaterial.SetColor("_BaseColor", outlineColor);
                    if (outlineMaterial.HasProperty("_Color"))
                        outlineMaterial.SetColor("_Color", outlineColor);
                }
            }
        }

        private void ApplyVisuals()
        {
            if (_material == null) return;
            if (_material.HasProperty("_BaseColor")) _material.SetColor("_BaseColor", _currentColor);
            if (_material.HasProperty("_Color")) _material.SetColor("_Color", _currentColor);
            if (_material.HasProperty("_EmissionColor"))
            {
                _material.EnableKeyword("_EMISSION");
                _material.SetColor("_EmissionColor", _currentColor * _currentEmission);
            }
        }

        /// <summary>Короткая вспышка — отклик на касание/активацию.</summary>
        public void Flash()
        {
            _flash = 1f;
        }

        private void OnHoverEntered(HoverEnterEventArgs args)
        {
            _hovered = true;
        }

        private void OnHoverExited(HoverExitEventArgs args)
        {
            _hovered = false;
        }

        private void OnSelectEntered(SelectEnterEventArgs args)
        {
            _selected = true;
            Flash();
            if (anchor != null) anchor.ReleaseAnchor();
            Debug.Log("[Task7] Artifact grabbed by " + args.interactorObject);
        }

        private void OnSelectExited(SelectExitEventArgs args)
        {
            _selected = false;
            Debug.Log("[Task7] Artifact released");
        }

        private void OnActivated(ActivateEventArgs args)
        {
            Flash();
        }
    }
}