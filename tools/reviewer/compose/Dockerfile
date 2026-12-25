FROM saddle-review:local
COPY setup.sh start.sh seed.sh serve.py /opt/reviewer/
WORKDIR /opt/reviewer
ENTRYPOINT ["/usr/bin/env", "-i", "PATH=/usr/local/bin:/usr/bin:/bin", "sh", "start.sh"]
