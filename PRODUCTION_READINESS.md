# BBH – Linge de Maison : Évaluation de Préparation à la Production

**Date :** 16 décembre 2026  
**Verdict global :** **CONDITIONALLY READY — PRÊT AU NIVEAU DU CODE ET DES TESTS LOCAUX / BLOQUÉ PAR LES PRÉREQUIS D'INFRASTRUCTURE EXTERNE**

L'application Node.js + SQLite est techniquement durcie et validée en local sur l'ensemble des tests automatisés (`26/26` fonctionnels, `28/28` sécurité, `0` vulnérabilité `npm audit`). En revanche, la mise en ligne publique exige encore le provisionnement et la validation d'éléments d'infrastructure externes qui n'existent pas encore.

---

## 1. État de validation actuel

| Axe | Résultat | Preuve / Remarque |
|---|---|---|
| **Code applicatif & Logique métier** | **PASS** | Durcissement auth, bcrypt async, rate limit multi-clés, `ALLOWED_ORDER_TRANSITIONS`, quotas uploads, `schema_migrations`. |
| **Tests fonctionnels (`scripts/test.js`)** | **26/26 PASS** | Exécutés en base SQLite temporaire isolée (exit `0`). |
| **Tests sécurité (`scripts/security-test.js`)** | **28/28 PASS** | Inclut régressions rate-limit, `__Host-`, HTTP `//`, EXIF JPEG, `Livrée` terminale, anti-boucle `/account` (exit `0`). |
| **Dépendances (`npm audit --omit=dev`)** | **0 vulnérabilité** | Unique dépendance prod : `bcryptjs@^2.4.3`. |
| **Tests navigateur E2E (Desktop + Mobile)** | **PASS** | Storefront, recherche, panier, inscription, `/account`, checkout COD, `/admin` statuts, upload PNG `32×32` + suppression (`404`), rejets SVG (`400`) / PNG tronqué (`400`) / `> 5 Mio` (`413`) & mobile `390x844` PASS (`0` erreur console/CSP). |
| **Templates déploiement (`deploy/*`)** | **Revue statique OK** | `nginx-bbh.conf`, `nginx-bbh-zones.conf`, `bbh-proxy-params.conf`, `Caddyfile`, `backup-bbh.sh` (`bash -n` exit `0`), `bbh.service`, `.env.production.example`. |
| **Intégrité données locales réelles** | **INTACT** | `database/store.db` (`10` produits, `1` commande, `1` client, `1` admin), `uploads/*` et `.env` non modifiés. |

---

## 2. Prérequis bloquants avant ouverture au public

Aucun déploiement en production ne doit être ouvert au trafic client tant que les points suivants ne sont pas réalisés et vérifiés sur le serveur cible :

1. **Hébergement Node.js persistant (`>= 22.5.0`) avec disque local :**
   - Provisionner un VPS Linux persistant (non compatible avec des plateformes serverless ou éphémères sans disque persistant pour `database/store.db` et `uploads/`).
   - Installer Node.js `>= 22.5.0` (support natif de `node:sqlite`).
2. **Terminaison HTTPS / TLS et Proxy Inverse :**
   - Déployer [nginx-bbh.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh.conf) (+ [nginx-bbh-zones.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/nginx-bbh-zones.conf) et [bbh-proxy-params.conf](file:///c:/Users/PC/Desktop/mehdi/deploy/bbh-proxy-params.conf)) ou [Caddyfile](file:///c:/Users/PC/Desktop/mehdi/deploy/Caddyfile) sur le domaine réel avec certificat Let's Encrypt valide (`TLS 1.2` / `TLS 1.3`).
   - Vérifier que le pare-feu bloque le port `3000` depuis Internet (`HOST=127.0.0.1` uniquement).
   - Activer si souhaité la restriction IP/VPN sur `/admin`, `/api/admin/` **et** `/api/admin/login`.
3. **Configuration et secrets de production :**
   - Créer `/opt/bbh/.env` (`chmod 600`) à partir de [.env.production.example](file:///c:/Users/PC/Desktop/mehdi/.env.production.example) avec un `APP_SECRET` CSPRNG unique (>= 48 octets), `NODE_ENV=production`, `APP_ORIGIN=https://<DOMAINE_REEL>`, `TRUST_PROXY=true`, `TRUSTED_PROXIES=127.0.0.1,::1,::ffff:127.0.0.1`.
   - Exécuter `npm run migrate` puis créer/renouveler les accès administrateur via `npm run create-admin` (saisie interactive uniquement).
4. **Sauvegardes chiffrées hors site (`age` + `rclone`) et test de restauration :**
   - Provisionner `age`, la clé publique `/etc/bbh/backup.age.pub` (clé privée conservée hors serveur), `OFFSITE_REMOTE` via `rclone`, planifier [backup-bbh.sh](file:///c:/Users/PC/Desktop/mehdi/deploy/backup-bbh.sh) et valider une restauration complète sur une machine isolée.
5. **Contrôles post-déploiement en pré-production :**
   - Re-vérifier en conditions réelles HTTPS (derrière Nginx/Caddy) le téléversement d'une image produit et CMS depuis `/admin`.
   - Exécuter un scan DAST (ex. **OWASP ZAP** Baseline / Active Scan) sur la pré-production HTTPS avant l'annonce publique.
   - Vérifier les journaux `systemd` (`bbh.service`), la rotation des logs IP (`journald` / `logrotate`) et l'émission effective des cookies `__Host-`.

---

## 3. Risques résiduels connus

- **Limiteur de débit en mémoire (`RateLimiter`) :** réinitialisé lors d'un redémarrage du processus Node.js ; la couche Nginx (`bbh_auth`, `bbh_admin`, `bbh_general`) ou un WAF amont reste indispensable en production.
- **Absence de MFA natif sur `/admin` :** la sécurité admin repose sur mot de passe fort, session 12h, `__Host-` + `CSRF`, limitation multi-clés et journal `ADMIN_ACTION` ; l'ajout d'une restriction VPN/IP ou MFA au proxy amont reste recommandé.
- **Mono-instance SQLite :** BBH ne doit pas être mis à l'échelle horizontalement sur plusieurs instances Node sans changement d'architecture de stockage.
