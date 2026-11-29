using UnityEngine;

namespace Task7
{
    /// <summary>
    /// Возвращает артефакт в исходное состояние: viewer-space, исходный масштаб.
    /// Вызывается двойным тапом по экрану и HTML-кнопкой «Сброс»
    /// (SendMessage("Artifact", "ResetToViewer")).
    /// </summary>
    public class ArtifactReset : MonoBehaviour
    {
        public ViewerSpaceAnchor anchor;
        public PinchScaleGesture scaler;
        public Vector3 resetLocalScale = new Vector3(0.3f, 0.3f, 0.3f);

        private void Awake()
        {
            if (anchor == null) anchor = GetComponent<ViewerSpaceAnchor>();
            if (scaler == null) scaler = GetComponent<PinchScaleGesture>();
        }

        /// <summary>Публичный метод для WebGL-кнопки и двойного тапа.</summary>
        public void ResetToViewer()
        {
            if (scaler != null) scaler.ResetScale();
            transform.localScale = resetLocalScale;
            if (anchor != null) anchor.ResetToViewer();
            var feedback = GetComponent<ArtifactInteractionFeedback>();
            if (feedback != null) feedback.Flash();
            Debug.Log("[Task7] Artifact reset");
        }
    }
}