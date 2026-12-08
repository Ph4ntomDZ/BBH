(() => {
  const { api } = window.LH;

  const params = new URLSearchParams(location.search);
  const redirectParam = params.get('redirect') || '';
  const mode = document.body.dataset.authMode;

  function getPostAuthUrl() {
    if (redirectParam === 'checkout') return '/?checkout=1';
    if (redirectParam === 'account') return '/account';
    return '/account';
  }

  function preserveRedirectLinks() {
    if (!redirectParam) return;
    const notice = document.getElementById('checkoutNotice');
    if (notice && redirectParam === 'checkout') {
      notice.classList.remove('is-hidden');
      notice.style.display = 'block';
    }
    const suffix = `?redirect=${encodeURIComponent(redirectParam)}`;
    const alt = document.getElementById('altAuthLink');
    const navReg = document.getElementById('navRegisterLink');
    const navLog = document.getElementById('navLoginLink');
    if (alt) alt.href = (mode === 'login' ? '/register' : '/login') + suffix;
    if (navReg) navReg.href = '/register' + suffix;
    if (navLog) navLog.href = '/login' + suffix;
  }

  function showErr(msg) {
    const box = document.getElementById('authError');
    if (!box) return;
    if (!msg) {
      box.classList.add('is-hidden');
      box.style.display = 'none';
      box.textContent = '';
    } else {
      box.textContent = msg;
      box.classList.remove('is-hidden');
      box.style.display = 'block';
    }
  }

  function bindPasswordToggles() {
    document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
      btn.onclick = () => {
        const input = document.getElementById(btn.dataset.togglePw);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Masquer' : 'Afficher';
      };
    });
  }

  async function checkAlreadyAuthenticated() {
    try {
      const me = await api('/api/auth/me');
      if (me.authenticated) {
        window.location.replace(getPostAuthUrl());
      }
    } catch {
      // Stay on auth page
    }
  }

  function bindLogin() {
    const form = document.getElementById('loginForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showErr('');
      const email = document.getElementById('email').value.trim();
      const password = document.getElementById('password').value;
      if (!email || !password) {
        return showErr('Veuillez remplir votre e-mail et votre mot de passe.');
      }

      const btn = document.getElementById('submitBtn');
      btn.disabled = true;
      btn.textContent = 'Connexion…';
      try {
        await api('/api/auth/login', {
          method: 'POST',
          body: { email, password },
        });
        window.location.href = getPostAuthUrl();
      } catch (err) {
        showErr(err.message);
        btn.disabled = false;
        btn.textContent = 'Se connecter';
      }
    });
  }

  function bindRegister() {
    const form = document.getElementById('registerForm');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showErr('');
      const fullName = document.getElementById('full_name').value.trim();
      const email = document.getElementById('email').value.trim();
      const phone = document.getElementById('phone').value.trim();
      const password = document.getElementById('password').value;
      const confirmPassword = document.getElementById('confirm_password').value;

      if (!fullName || !email || !phone || !password || !confirmPassword) {
        return showErr('Tous les champs sont obligatoires.');
      }
      if (password !== confirmPassword) {
        return showErr('Les mots de passe ne correspondent pas.');
      }

      const btn = document.getElementById('submitBtn');
      btn.disabled = true;
      btn.textContent = 'Création du compte…';
      try {
        await api('/api/auth/register', {
          method: 'POST',
          body: {
            full_name: fullName,
            email,
            phone,
            password,
            confirm_password: confirmPassword,
          },
        });
        window.location.href = getPostAuthUrl();
      } catch (err) {
        showErr(err.message);
        btn.disabled = false;
        btn.textContent = 'Créer mon compte';
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    preserveRedirectLinks();
    bindPasswordToggles();
    checkAlreadyAuthenticated();
    if (mode === 'login') bindLogin();
    if (mode === 'register') bindRegister();
  });
})();
