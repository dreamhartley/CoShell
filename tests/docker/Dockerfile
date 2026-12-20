ARG BASE
FROM ${BASE}
RUN set -eu; \
    if command -v apk >/dev/null; then \
        apk add --no-cache openssh-server openssh-keygen; \
        adduser -D -s /bin/sh tester; \
    else \
        apt-get update; \
        DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openssh-server; \
        rm -rf /var/lib/apt/lists/*; \
        useradd -m -s /bin/sh tester; \
    fi; \
    passwd -d tester; \
    rm -f /etc/ssh/ssh_host_*; \
    mkdir -p /run/sshd; \
    printf '%s\n' 'HostKey /etc/ssh/ssh_host_ed25519_key' 'AllowUsers tester' \
      'AuthenticationMethods publickey' 'PasswordAuthentication no' 'PermitEmptyPasswords no' \
      'PermitRootLogin no' 'DisableForwarding yes' 'Subsystem sftp internal-sftp' >/etc/ssh/sshd_config
CMD ["sh","-ec","test -n \"$TEST_PUBLIC_KEY\"; mkdir -p /home/tester/.ssh; echo \"$TEST_PUBLIC_KEY\" > /home/tester/.ssh/authorized_keys; chown -R tester /home/tester/.ssh; ssh-keygen -A; exec /usr/sbin/sshd -D -e"]
