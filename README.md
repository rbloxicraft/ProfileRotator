# ProfileRotator — pps Discord qui tournent toutes seules + profil YABDP4Nitro

Plugin BetterDiscord (un seul fichier : `ProfileRotator.plugin.js`, v0.6.0). Il gère deux **pistes** indépendantes, chacune avec son propre planning :

1. **Les pps** : chaque pp reste **le nombre de jours que tu choisis** (1 par défaut), puis la suivante prend le relais, à l'heure prévue (00:00 par défaut).
   - **Vraie pp** changée sur Discord (visible par tout le monde).
   - **Couleurs du thème** extraites de la pp (ou de la bannière), écrites en **3y3 invisible dans la bio** → thème de profil assorti pour les utilisateurs de YABDP4Nitro / Vencord.
   - Optionnel : la pp aussi en **3y3 dans le statut** (`P{hash}`) → GIF animé sans Nitro, visible des utilisateurs de YABDP4Nitro.
2. **La bannière** (3y3 `B{hash}` dans la bio, visible des utilisateurs de YABDP4Nitro), au choix :
   - **Associée** : une bannière par pp (celles qui n'en ont pas utilisent la bannière globale) ;
   - **Globale** : une seule pour toutes ;
   - **Rotation indépendante** : une liste de bannières qui tourne avec ses propres durées, indépendamment des pps ;
   - **Aucune**.

Si Discord était fermé au moment prévu, le planning suit le calendrier : au lancement suivant, c'est l'image qui *devait* être active aujourd'hui qui s'applique (un seul changement, pas de rattrapage en cascade).

## Installation

Copie le fichier du plugin dans `%APPDATA%\BetterDiscord\plugins\ProfileRotator.plugin.js`.
Dans Discord : **Paramètres → Plugins → ProfileRotator → activer**, puis ouvrir les **réglages du plugin**. (`Ctrl+R` dans Discord après une mise à jour du fichier.)

## Décoration et effet par pp

Dans **Mes pps**, ouvre **Déco & effet** sur la photo à personnaliser.

1. Recherche une décoration par nom, collection ou identifiant. Les aperçus la superposent à ta photo.
2. Ouvre **Effet de profil** pour ajouter un effet. **Retirer** efface seulement le choix de l’onglet ouvert.
3. Vérifie le compteur de bio. **Enregistrer** prépare une pp inactive. **Appliquer au profil** met à jour la pp active sans renvoyer sa photo.

Le plugin charge le [catalogue utilisé par YABDP4Nitro](https://github.com/aamiaa/discord-api-diff/blob/main/collectibles.json) à l’ouverture du sélecteur. Les miniatures viennent du CDN de Discord. Chaque pp conserve ses identifiants en local et la rotation fonctionne même si le catalogue devient inaccessible. Les effets sans miniature restent accessibles par leur nom.

La décoration (`/a` suivi du SKU) et l’effet (`fx` suivi du SKU) utilisent uniquement les codes invisibles de la bio. Ils sont visibles avec les options correspondantes de YABDP4Nitro. Le premier choix appliqué remplace les codes de décoration et d’effet existants. Passer ensuite à une pp sans accessoires retire les codes gérés par le plugin. Les changements de bannière seuls conservent les accessoires.

Le compteur applique une limite prudente de **190 unités UTF-16**, texte, espaces, emojis et codes invisibles compris. Il peut donc compter davantage que les caractères visibles. Un contrôle final avant le changement de photo bloque toute rotation trop longue, sans raccourcir le texte. Pour gagner jusqu’à 35 unités, coche **Désactiver les couleurs 3y3 pour cette pp**. La couleur publique de la bannière reste indépendante.

## Envoi direct sur Imgur

YABDP4Nitro n'accepte que des images **Imgur**. Imgur a **fermé les inscriptions API** en 2025 (plus aucun Client-ID délivrable). Le plugin contourne ça de deux façons :

- **Envoi direct (par défaut)** : quand tu ajoutes une bannière (ou une pp 3y3) en **fichier**, le plugin la recadre, l'envoie lui-même sur Imgur **en anonyme** (avec la méthode du site imgur.com lui-même), puis associe la bannière à la pp choisie. Plus rien à coller. Ce n'est pas une méthode officielle : elle peut cesser de fonctionner, et ces images ne sont pas rattachées à ton compte Imgur. Les images retirées du plugin sont supprimées d'Imgur.
- **Par lien** : n'importe quel lien Imgur fonctionne — image directe (`https://i.imgur.com/…`), page d'image, publication (« New post » → *Copier le lien*, `https://imgur.com/a/…`), album, galerie. Le plugin retrouve l'image tout seul. Bouton **🔗 Bannière** sur une pp, ou **Bannière globale (lien)**.

Si tu possèdes déjà un Client-ID Imgur (d'avant 2025), tu peux le renseigner : il sera utilisé à la place de l'envoi anonyme.

## Recadrage à l'ajout

Chaque image ajoutée en fichier passe par un recadrage :

- **pp** : le cadre rond montre exactement ce que Discord affiche. Glisse l'image, règle le zoom, **Valider** (ou **Sans recadrer**).
- **bannière** : le cadre bandeau (2,5:1) montre ce que Discord affiche sur ton profil. Zoom, glisser, ou boutons **Haut / Centrée / Bas**.

Les GIF sont convertis en image fixe (1ʳᵉ frame) pour la vraie pp. Plusieurs images ajoutées d'un coup sont rangées dans l'ordre où tu valides leur recadrage.

## Configuration (réglages du plugin)

| Réglage | Détail |
|---|---|
| **Ajouter des pps** | Fichiers PNG/JPG/GIF, ou glisse-dépose des images sur la zone. Les GIF sont convertis en image fixe (1ʳᵉ frame) pour la vraie pp. Poignée ⠿ pour réordonner. |
| **▶ Utiliser** | Applique la photo, sa bannière, ses couleurs et ses accessoires. |
| **Déco & effet** | Choisis une décoration et un effet de profil pour cette photo. |
| **🔗 Bannière** | Option de secours quand l’envoi direct est désactivé sans Client-ID personnel. La bannière suit la pp choisie. |
| **🖼 Bannière** | Importe une image. Pour préserver l’animation, choisis **Garder le GIF animé**. Seule la pp active modifie immédiatement la bio. |
| **🔗 GIF pp** (si la pp 3y3 est activée) | Pareil avec le lien Imgur d'un GIF : **OK pp 3y3** écrit `P{hash}` dans ton statut tout de suite. |
| **Durée (jours)** sur chaque ligne | `1` = change tous les jours, `3` = reste 3 jours, etc. (uniquement si la rotation automatique est activée). |
| **Sélecteurs de couleur + Auto** | Ajuste à la main les deux couleurs du thème d'une pp ; « Auto » recalcule depuis l'image. |
| **Ordre / Heure** | Dans l'ordre ou aléatoire ; heure locale du changement. |
| **Bannière de profil** | Mode : associée à chaque pp / globale / rotation indépendante / aucune. Un lien collé dans « Bannière globale (lien) » est écrit dans la bio tout de suite. |
| **Source des couleurs** | La pp ou la bannière (téléchargée depuis Imgur pour en tirer les couleurs). |
| **Style des couleurs** | Vif · Doux · Sombre (recalcule les couleurs « auto »). |
| **Aussi la pp en 3y3 dans le statut** | Nécessite le lien Imgur d'un GIF pour chaque pp (bouton 🔗 GIF pp). |
| **Aperçu** | Carte de profil (bannière + pp + dégradé) de la pp active ou à venir. |
| **Appliquer … maintenant** | Applique tout de suite la pp suivante / la bannière suivante, sans attendre l'heure. |
| **Diagnostic** | Vérifie ce que répond Discord et ce que ton écran affiche. |

### Mode manuel : un stock de pps rattachées à des bannières, sans rotation

Désactive **« Rotation automatique activée »**. Tes pps restent dans la liste (titre « Stock de pps — mode manuel »), chacune avec sa bannière et ses couleurs ; clique **▶ Utiliser** sur celle que tu veux. Rien ne change tout seul. Réactive l'interrupteur pour retrouver la rotation.

Un toast résume chaque changement ; en cas d'erreur, le message exact de Discord/Imgur s'affiche (aussi dans la console, `Ctrl+Shift+I`).

## Comment ça marche

- **3y3** : caractères Unicode invisibles `U+E0000 + ascii`, format identique à YABDP4Nitro 7.x et Vencord (`FakeProfileThemes`). Couleurs `[#primaire,#accent]` et bannière `B{hash}` dans la bio, pp `P{hash}` dans le statut. Ton texte et les données des autres plugins sont conservés ; chaque piste ne touche qu'à « ses » payloads (l'autre est préservé).
- **Planning** : « créneaux » numérotés (une journée locale commençant à l'heure choisie, ce qui gère l'heure d'été/hiver). Chaque élément dure N créneaux. Le plugin mémorise **l'instant réel** où la pp (ou la bannière) en cours a pris son service : si tu changes l'heure de rotation, le planning est recalculé avec la nouvelle heure — si elle est déjà passée depuis la prise de service, le changement se fait tout de suite (rattrapage, comme après une nuit Discord fermé) ; sinon il aura lieu pile à cette heure. En mode séquentiel on avance dans le calendrier jusqu'à l'élément du jour ; en aléatoire on tire un autre élément dès que la durée est écoulée.
- **Échecs** (limite de fréquence de changement d'avatar de Discord, réseau…) : nouvel essai automatique avec un délai croissant (5, 10, 20, 40, 60 min), 6 tentatives maximum par créneau ; les succès remettent les compteurs à zéro. Évite de cliquer « Appliquer » de nombreuses fois d'affilée : Discord limite la fréquence de changement d'avatar.
- **Couleurs** : quantification *median cut* de l'image (masque circulaire, centre pondéré), couleur dominante + accent distinct, ajustées dans l'espace CIE Lab pour rester lisibles (texte blanc).
- **Stockage** : images dans IndexedDB (côté client Discord), réglages via `BdApi.Data` (`ProfileRotator.data.json`).
- **API Discord** : module HTTP interne du client (token géré par Discord), repli sur `fetch` + token sinon.
- **Ton client Discord** : après un changement fait par le plugin, le client n'est pas prévenu par Discord. Il fait donc ce que le client fait lui-même après une sauvegarde de profil : il prévient ses stores pour ta pp (`CURRENT_USER_UPDATE`), corrige la fiche qu'il garde en cache pour toi (bio, couleur de bannière, couleurs du thème — c'est de ce cache que vient la couleur affichée, recalculée par YABDP4Nitro depuis la bio) et la fait re-télécharger. Sans ça, ta fiche continuait d'afficher les couleurs de la pp précédente, même après un redémarrage de Discord. Au lancement du plugin, cette fiche est resynchronisée (une lecture, aucune écriture).

## Limites / à savoir

- Couleurs, bannière et pp 3y3 ne sont visibles **que des gens qui ont YABDP4Nitro** (couleurs : aussi Vencord). La vraie pp est visible par tout le monde.
- Discord doit être ouvert au moment de la rotation (sinon rattrapage au lancement suivant).
- Changer sa pp automatiquement est de l'automatisation de compte : consulte les [règles Discord](https://discord.com/terms) avant d’activer la rotation.
- [Discord limite la bio à 190 caractères](https://support.discord.com/hc/fr/articles/4403147417623). Le compteur inclut les codes 3y3.
- **Ta bio est protégée** : le plugin lit ta bio auprès de Discord (et, par sécurité, compare avec ce que ton client affiche), n'écrit jamais un texte plus court que l'existant, garde une sauvegarde de ton texte (« Restaurer ma bio » dans le panneau) et relit la bio après chaque écriture. Les caractères 3y3 (invisibles) sont ajoutés à la fin de ton texte, jamais à la place.
- **Bannière = image Imgur obligatoire** (YABDP4Nitro n'accepte rien d'autre) : soit un fichier (recadré puis envoyé directement par le plugin, anonymement), soit un lien Imgur (image directe ou publication).

## Tests

```powershell
node --test --test-timeout=20000 test/core.test.mjs   # logique pure (3y3, bio, planning, couleurs, liens Imgur)
node test/run_headless.mjs harness-crop.html            # recadrage de la bannière
node test/run_headless.mjs harness.html                 # couleurs/canvas/IndexedDB dans Chrome headless
node test/run_headless.mjs "harness-ui.html#http"       # flux complet, module HTTP interne simulé
node test/run_headless.mjs "harness-ui.html#fetch"      # flux complet, fallback fetch + token simulé
```
