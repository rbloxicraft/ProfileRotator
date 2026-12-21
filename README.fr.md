# ProfileRotator

[English](README.md) · **Français**

Programmez le changement de votre photo de profil Discord avec BetterDiscord. Vous pouvez associer une bannière à chaque photo et choisir combien de jours elle reste affichée.

> Les bannières importées sont envoyées sur Imgur. Les effets de [YABDP4Nitro](https://github.com/riolubruh/YABDP4Nitro) utilisent des caractères invisibles dans votre bio. Seuls les clients compatibles les affichent.

## Premier essai

1. Dans BetterDiscord, ouvrez **Paramètres → Plugins** puis le dossier des plugins.
2. Enregistrez le fichier brut [ProfileRotator.plugin.js](ProfileRotator.plugin.js) dans ce dossier, activez le plugin et ouvrez ses réglages.
3. Ajoutez deux photos, vérifiez l’aperçu puis cliquez sur **Utiliser** pour appliquer la première.
4. Choisissez la durée de chaque photo, l’ordre et l’heure du changement.

## Personnalisation

- **Rotation des photos de profil** : changement automatique à l'heure de ton choix (00:00 par défaut), avec une durée en jours réglable pour chaque photo, dans l'ordre ou au hasard. Si Discord était fermé au moment prévu, le changement se fait au lancement suivant.
- **Mode manuel** : sans rotation, applique la photo de ton choix avec **▶ Utiliser**, ou la suivante avec **Appliquer la pp suivante maintenant**.
- **Bannière de profil** : une bannière par photo, une seule pour toutes, ou des bannières qui tournent indépendamment des photos. Importe une image (recadrage intégré, GIF animés conservés) : elle est envoyée sur Imgur automatiquement.
- **Couleurs du thème** : extraites de la photo ou de la bannière, réglables à la main, en style vif, doux ou sombre.
- **Couleur de bannière Discord** : la couleur affichée en haut de ton profil suit la photo active.
- **Décoration et effet de profil** : choisis une décoration et un effet pour chaque photo, avec recherche dans le catalogue.
- **Photo de profil animée** (optionnel) : GIF animé sans Nitro, via le statut personnalisé.
- **Bio protégée** : ton texte n'est jamais raccourci et il est sauvegardé (« Restaurer ma bio »). Un compteur vérifie que la bio reste sous la limite de 190 caractères de Discord.
- **Aperçu du profil** (bannière, photo, couleurs) et réorganisation des photos par glisser-déposer.
